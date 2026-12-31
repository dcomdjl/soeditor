import {
  createManagedSurfaceFailure,
  managedSurfaceDiagnostic,
  ManagedSurfaceFailure,
  type SurfaceFailureOptions,
} from "@soeditor/core/surface";
import { getCanvasFlowLayout } from "@soeditor/render-kernel";
import type { CanvasSurfaceDiagnostic } from "../../types.js";
import { CanvasDocumentComposerValidationError } from "../composition/composition-session.js";
import {
  CanvasAdapterProjectionError,
  UnsupportedCanvasNodeError,
} from "../projection/project-editor-state.js";
import { UnsupportedCanvasTextStyleError } from "../text-style.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";

export function runSurfaceCleanupCallbacks(
  cleanups: readonly (() => void)[],
): readonly unknown[] {
  const errors: unknown[] = [];
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

export function failedCanvasSurfaceDiagnostics(
  error: unknown,
  code: "SURFACE_FAILED" | "PRESENTATION_FAILED" = "SURFACE_FAILED",
): readonly CanvasSurfaceDiagnostic[] {
  const diagnostic = managedSurfaceDiagnostic(error);
  const details = diagnostic.details;
  return Object.freeze([
    Object.freeze({
      ...diagnostic,
      code,
      ...(details?.nodeType === undefined
        ? {}
        : { nodeType: details.nodeType }),
      ...(details?.nodeKey === undefined ? {} : { nodeKey: details.nodeKey }),
      ...(details?.adapterId === undefined
        ? {}
        : { adapterId: details.adapterId }),
      ...(details?.composerId === undefined
        ? {}
        : { composerId: details.composerId }),
      ...(details?.ownerKey === undefined
        ? {}
        : { ownerKey: details.ownerKey }),
    }),
  ]);
}

/**
 * Diagnostics of a usable Surface: the retained recoverable presentation
 * failure plus unsupported-node and composer diagnostics of a current
 * accepted frame (null when no accepted frame is current).
 */
export function presentationCanvasSurfaceDiagnostics(
  failedPresentation: { readonly error: unknown } | null,
  presentation: CanvasPresentationFrame | null,
): readonly CanvasSurfaceDiagnostic[] {
  const failures =
    failedPresentation === null
      ? []
      : failedCanvasSurfaceDiagnostics(
          failedPresentation.error,
          "PRESENTATION_FAILED",
        );
  if (presentation === null) {
    return Object.freeze(failures);
  }
  return Object.freeze([
    ...failures,
    ...presentation.formal.flows
      .flatMap((flow) => getCanvasFlowLayout(flow).unsupportedNodes ?? [])
      .map((item) =>
        Object.freeze({
          code:
            item.recovery === "editable-text"
              ? ("DEGRADED_TEXT" as const)
              : ("UNSUPPORTED_NODE" as const),
          outputIntegrity:
            item.recovery === "editable-text"
              ? ("degraded" as const)
              : ("incomplete" as const),
          ...(item.diagnosticCode === undefined
            ? {}
            : { diagnosticCode: item.diagnosticCode }),
          ...(item.adapterId === undefined
            ? {}
            : { adapterId: item.adapterId }),
          message: item.message,
          nodeType: item.nodeType,
          nodeKey: item.nodeKey,
        }),
      ),
    ...presentation.formalDiagnostics.map((item) =>
      Object.freeze({
        outputIntegrity: item.outputIntegrity,
        code: "COMPOSER_DIAGNOSTIC" as const,
        message: "Canvas document composer reported a diagnostic",
        composerId: presentation.composerId,
        diagnosticCode: item.code,
        ...(item.ownerKey === undefined ? {} : { ownerKey: item.ownerKey }),
      }),
    ),
  ]);
}

export function managedCanvasSurfaceFailure(
  cause: unknown,
  options: Omit<SurfaceFailureOptions, "cause">,
): ManagedSurfaceFailure {
  return cause instanceof ManagedSurfaceFailure
    ? cause
    : createManagedSurfaceFailure({ ...options, cause });
}

export function canvasRenderFailure(
  cause: unknown,
  invalidation: "overlay" | "paint" | "layout",
): ManagedSurfaceFailure {
  if (cause instanceof ManagedSurfaceFailure) {
    return cause;
  }
  if (
    cause instanceof AggregateError &&
    cause.message ===
      "Canvas candidate failed and the preceding accepted frame could not be restored"
  ) {
    return createManagedSurfaceFailure({
      diagnosticCode: "SURFACE_RENDER_FAILED",
      stage: "paint",
      safeMessage:
        "Canvas candidate failed and the preceding accepted frame could not be restored",
      cause,
      capability: "accepted-frame-recovery",
    });
  }
  if (isCanvasRasterBudgetFailure(cause)) {
    return canvasRasterBudgetFailure(cause);
  }
  if (cause instanceof UnsupportedCanvasNodeError) {
    return createManagedSurfaceFailure({
      diagnosticCode: "UNSUPPORTED_CANVAS_NODE",
      stage: "projection",
      safeMessage: "Canvas does not support a document node",
      cause,
      capability: "canvas-node-adapter",
      details: { nodeType: cause.nodeType, nodeKey: cause.nodeKey },
    });
  }
  if (cause instanceof CanvasAdapterProjectionError) {
    return createManagedSurfaceFailure({
      diagnosticCode: "INVALID_CANVAS_ADAPTER_PROJECTION",
      stage: "projection",
      safeMessage: "A Canvas node adapter returned an invalid projection",
      cause,
      ...(cause.property === undefined ? {} : { property: cause.property }),
      capability: "canvas-node-adapter-projection",
      details: { nodeKey: cause.nodeKey, adapterId: cause.adapterId },
    });
  }
  if (cause instanceof CanvasDocumentComposerValidationError) {
    return createManagedSurfaceFailure({
      diagnosticCode: "INVALID_CANVAS_DOCUMENT_COMPOSITION",
      stage: "composition",
      safeMessage:
        "A Canvas document composer returned invalid composition data",
      cause,
      property: cause.property,
      capability: "canvas-document-composition",
      details: { composerId: cause.composerId },
    });
  }
  if (cause instanceof UnsupportedCanvasTextStyleError) {
    return createManagedSurfaceFailure({
      diagnosticCode: "UNSUPPORTED_CANVAS_TEXT_STYLE",
      stage: "projection",
      safeMessage: "Canvas does not support persisted text semantics",
      cause,
      ...(cause.evidence.kind === "property"
        ? {
            property: cause.evidence.property,
            capability: "lexical-text-style",
          }
        : { capability: "lexical-text-format" }),
    });
  }
  switch (invalidation) {
    case "overlay":
      return createManagedSurfaceFailure({
        diagnosticCode: "SURFACE_OVERLAY_FAILED",
        stage: "overlay",
        safeMessage: "Canvas surface overlay rendering failed",
        cause,
        capability: "canvas-overlay",
      });
    case "paint":
      return createManagedSurfaceFailure({
        diagnosticCode: "SURFACE_RENDER_FAILED",
        stage: "paint",
        safeMessage: "Canvas surface repaint failed",
        cause,
        capability: "canvas-raster-paint",
      });
    case "layout":
      return createManagedSurfaceFailure({
        diagnosticCode: "SURFACE_RENDER_FAILED",
        stage: "layout",
        safeMessage: "Canvas surface frame derivation failed",
        cause,
        capability: "canvas-frame",
      });
  }
}

export function canvasPaintFailure(
  cause: unknown,
  safeMessage: string,
): ManagedSurfaceFailure {
  if (cause instanceof ManagedSurfaceFailure) {
    return cause;
  }
  return isCanvasRasterBudgetFailure(cause)
    ? canvasRasterBudgetFailure(cause)
    : createManagedSurfaceFailure({
        diagnosticCode: "SURFACE_RENDER_FAILED",
        stage: "paint",
        safeMessage,
        cause,
        capability: "canvas-raster-paint",
      });
}

function isCanvasRasterBudgetFailure(cause: unknown): cause is RangeError {
  return (
    cause instanceof RangeError &&
    /\braster(?: window| plan)? budget\b|\braster plan exceed\b/iu.test(
      cause.message,
    )
  );
}

function canvasRasterBudgetFailure(cause: unknown): ManagedSurfaceFailure {
  return createManagedSurfaceFailure({
    diagnosticCode: "CANVAS_RASTER_BUDGET_EXCEEDED",
    stage: "resource",
    safeMessage: "Canvas raster budget was exceeded",
    cause,
    capability: "canvas-raster-budget",
  });
}
