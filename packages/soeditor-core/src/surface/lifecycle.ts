import { SurfaceDisposedError } from "./types.js";

export type SurfaceLifecycleState =
  "attaching" | "ready" | "failed" | "disposed";

export interface SurfaceLifecycle {
  readonly ready: Promise<void>;
  readonly closed: Promise<void>;
  getState(): SurfaceLifecycleState;
  /** Terminal failure, aggregated with cleanup failures when cleanup threw. */
  getFailure(): unknown | null;
  /** Original terminal cause, never replaced by cleanup aggregation. */
  getPrimaryFailure(): unknown | null;
  addCleanup(cleanup: () => void): void;
  markReady(): void;
  fail(error: unknown): void;
  dispose(): void;
  assertUsable(): void;
  canInteract(): boolean;
}

export interface SurfaceLifecycleOptions {
  /** Observes the primary terminal cause after cleanup has completed. */
  readonly onFailure?: (error: unknown) => void;
}

/** Small transaction owner for one attached Surface. */
export function createSurfaceLifecycle(
  options: SurfaceLifecycleOptions = {},
): SurfaceLifecycle {
  let state: SurfaceLifecycleState = "attaching";
  let failure: unknown | null = null;
  let primaryFailure: unknown | null = null;
  const cleanups: Array<() => void> = [];
  const ready = deferred();
  const closed = deferred();

  const isTerminal = (): boolean => state === "failed" || state === "disposed";

  const cleanupAll = (): unknown[] => {
    const errors: unknown[] = [];
    for (let cleanup = cleanups.pop(); cleanup; cleanup = cleanups.pop()) {
      try {
        cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  };

  return {
    ready: ready.promise,
    closed: closed.promise,
    getState: () => state,
    getFailure: () => failure,
    getPrimaryFailure: () => primaryFailure,

    addCleanup(cleanup): void {
      if (isTerminal()) {
        cleanup();
      } else {
        cleanups.push(cleanup);
      }
    },

    markReady(): void {
      if (state === "attaching") {
        state = "ready";
        ready.resolve();
      }
    },

    fail(error): void {
      if (isTerminal()) {
        return;
      }
      state = "failed";
      primaryFailure = error;
      const cleanupErrors = cleanupAll();
      failure =
        cleanupErrors.length === 0
          ? error
          : new AggregateError([error, ...cleanupErrors], "Surface failed");
      try {
        options.onFailure?.(error);
      } catch {
        // Diagnostic-only observer; it must not replace the Surface failure.
      }
      // No-op when `ready` already resolved.
      ready.reject(failure);
      closed.resolve();
    },

    dispose(): void {
      if (state === "disposed") {
        return;
      }
      if (state === "attaching") {
        ready.reject(new SurfaceDisposedError("Surface disposed before ready"));
      }
      state = "disposed";
      const cleanupErrors = cleanupAll();
      closed.resolve();
      if (cleanupErrors.length > 0) {
        throw new AggregateError(cleanupErrors, "Surface cleanup failed");
      }
    },

    assertUsable(): void {
      if (state === "disposed") {
        throw new SurfaceDisposedError();
      }
      if (state === "failed") {
        throw new Error("The editor surface is in a failed state");
      }
    },

    canInteract: () => state === "ready",
  };
}

interface Deferred {
  readonly promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  // Guard callers that observe only `closed` or catch synchronous mount errors
  // without awaiting `ready`; awaiting `promise` still rejects normally.
  void promise.catch(() => undefined);
  return { promise, resolve, reject };
}
