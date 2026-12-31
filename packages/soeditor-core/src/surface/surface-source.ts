type SurfaceTermination = Readonly<
  {
    readonly sessionId: number;
    readonly kind: "canvas" | "dom";
  } & (
    | { readonly reason: "disposed" }
    | { readonly reason: "failed"; readonly diagnosticCode: string }
  )
>;

export type EditorSurfaceSnapshot =
  | {
      readonly status: "idle";
      /** Absent before the first mount. Never carries a runtime or an error object. */
      readonly termination?: SurfaceTermination;
      readonly revision: number;
    }
  | {
      readonly status: "mounted";
      readonly revision: number;
      readonly sessionId: number;
      readonly kind: "canvas" | "dom";
      readonly phase: "attaching" | "ready";
    };

/**
 * Editor-lifetime, read-only view of the currently attached Surface session.
 *
 * Snapshot publication notifies subscribers synchronously. Every `subscribe`
 * call owns an independent, idempotently releasable lease, including repeated
 * subscriptions of the same listener. A listener exception is isolated from
 * the publisher and the remaining listeners. If a listener synchronously
 * triggers a newer revision, the outer notification round stops; the nested
 * publication already notified every subscriber. After editor disposal,
 * `subscribe` throws.
 */
export interface EditorSurfaceSource {
  /** Return the current immutable snapshot without registering a listener. */
  getSnapshot(): EditorSurfaceSnapshot;
  /** Subscribe under the synchronous notification contract described above. */
  subscribe(listener: () => void): () => void;
}

/** @internal The current mounted snapshot is the editor's exclusive lease. */
export interface EditorSurfaceStore {
  readonly source: EditorSurfaceSource;
  beginMount(kind: "canvas" | "dom"): number;
  markReady(sessionId: number): void;
  release(sessionId: number, diagnosticCode?: string): void;
  dispose(): void;
}

interface Subscription {
  readonly listener: () => void;
}

export function createEditorSurfaceStore(): EditorSurfaceStore {
  let snapshot: EditorSurfaceSnapshot = Object.freeze({
    status: "idle",
    revision: 0,
  });
  let nextSessionId = 0;
  let disposed = false;
  const listeners = new Set<Subscription>();

  const publishSnapshot = (next: EditorSurfaceSnapshot): void => {
    snapshot = next;
    for (const subscription of [...listeners]) {
      if (snapshot !== next) {
        return;
      }
      if (!listeners.has(subscription)) {
        continue;
      }
      try {
        subscription.listener();
      } catch {
        // Read-only session observers must not break Surface mount or cleanup.
      }
    }
  };

  const publishIdleIfMounted = (diagnosticCode?: string): void => {
    if (snapshot.status === "mounted") {
      publishSnapshot(
        Object.freeze({
          status: "idle",
          termination: Object.freeze({
            sessionId: snapshot.sessionId,
            kind: snapshot.kind,
            ...(diagnosticCode === undefined
              ? { reason: "disposed" as const }
              : { reason: "failed" as const, diagnosticCode }),
          }),
          revision: snapshot.revision + 1,
        }),
      );
    }
  };

  const source: EditorSurfaceSource = Object.freeze({
    getSnapshot: () => snapshot,
    subscribe(listener: () => void): () => void {
      if (disposed) {
        throw new Error(
          "Cannot subscribe to EditorSurfaceSource after the editor has been disposed",
        );
      }
      const subscription: Subscription = { listener };
      listeners.add(subscription);
      return () => {
        listeners.delete(subscription);
      };
    },
  });

  return {
    source,
    beginMount(kind: "canvas" | "dom"): number {
      if (disposed) {
        throw new Error(
          "Cannot begin a Surface session after the editor has been disposed",
        );
      }
      if (snapshot.status === "mounted") {
        throw new Error("An EditorSurface session is already active");
      }
      const sessionId = ++nextSessionId;
      publishSnapshot(
        Object.freeze({
          status: "mounted",
          revision: snapshot.revision + 1,
          sessionId,
          kind,
          phase: "attaching",
        }),
      );
      return sessionId;
    },
    markReady(sessionId: number): void {
      if (
        disposed ||
        snapshot.status !== "mounted" ||
        snapshot.sessionId !== sessionId ||
        snapshot.phase === "ready"
      ) {
        return;
      }
      publishSnapshot(
        Object.freeze({
          status: "mounted",
          revision: snapshot.revision + 1,
          sessionId,
          kind: snapshot.kind,
          phase: "ready",
        }),
      );
    },
    release(sessionId: number, diagnosticCode?: string): void {
      if (snapshot.status !== "mounted" || snapshot.sessionId !== sessionId) {
        return;
      }
      publishIdleIfMounted(diagnosticCode);
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      publishIdleIfMounted();
      listeners.clear();
    },
  };
}
