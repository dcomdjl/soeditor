import type { SurfaceDiagnostic, SurfaceFailureStage } from "./types.js";

/** Surface-owned stable failure identifier; Core does not enumerate runtimes. */
export type SurfaceFailureDiagnosticCode = string;

export interface SurfaceFailureOptions {
  readonly diagnosticCode: SurfaceFailureDiagnosticCode;
  readonly stage: SurfaceFailureStage;
  readonly safeMessage: string;
  readonly cause: unknown;
  readonly property?: string;
  readonly capability?: string;
  readonly details?: Readonly<Record<string, string>>;
}

/** Internal failure wrapper separating a safe public description from cause. */
export class ManagedSurfaceFailure extends Error {
  readonly diagnosticCode: SurfaceFailureDiagnosticCode;
  readonly stage: SurfaceFailureStage;
  readonly safeMessage: string;
  readonly property: string | undefined;
  readonly capability: string | undefined;
  readonly details: Readonly<Record<string, string>> | undefined;

  constructor(options: SurfaceFailureOptions) {
    super(options.safeMessage, { cause: options.cause });
    this.name = "ManagedSurfaceFailure";
    this.diagnosticCode = options.diagnosticCode;
    this.stage = options.stage;
    this.safeMessage = options.safeMessage;
    this.property = options.property;
    this.capability = options.capability;
    this.details =
      options.details === undefined
        ? undefined
        : Object.freeze({ ...options.details });
  }
}

export function createManagedSurfaceFailure(
  options: SurfaceFailureOptions,
): ManagedSurfaceFailure {
  return new ManagedSurfaceFailure(options);
}

export function managedSurfaceDiagnostic(failure: unknown): SurfaceDiagnostic {
  if (failure instanceof ManagedSurfaceFailure) {
    return Object.freeze({
      code: "SURFACE_FAILED",
      message: failure.safeMessage,
      diagnosticCode: failure.diagnosticCode,
      stage: failure.stage,
      ...(failure.property === undefined ? {} : { property: failure.property }),
      ...(failure.capability === undefined
        ? {}
        : { capability: failure.capability }),
      ...(failure.details === undefined ? {} : { details: failure.details }),
    });
  }
  return Object.freeze({
    code: "SURFACE_FAILED",
    message: "The editor surface failed",
    diagnosticCode: "SURFACE_INTERNAL_FAILED",
    stage: "unknown",
  });
}
