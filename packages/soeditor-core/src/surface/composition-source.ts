import type { NodeKey } from "lexical";

export interface SurfaceCompositionPoint {
  readonly key: NodeKey;
  readonly offset: number;
  readonly type: "text" | "element";
}

export interface SurfaceCompositionRange {
  readonly anchor: SurfaceCompositionPoint;
  readonly focus: SurfaceCompositionPoint;
}

export type SurfaceCompositionStorage = "surface-draft" | "native-editor-state";

export type SurfaceCompositionSnapshot =
  | {
      readonly status: "idle";
      readonly revision: number;
    }
  | {
      readonly status: "composing";
      readonly revision: number;
      readonly sessionId: number;
      readonly surface: "canvas" | "dom";
      readonly storage: SurfaceCompositionStorage;
      readonly preedit: string;
      readonly range: SurfaceCompositionRange | null;
    };

/**
 * Editor-lifetime, read-only view of the currently attached Surface's IME.
 *
 * Snapshot publication notifies subscribers synchronously. Every `subscribe`
 * call owns an independent, idempotently releasable lease, including repeated
 * subscriptions of the same listener. A listener exception is isolated from
 * the publisher and the remaining listeners. If a listener synchronously
 * publishes a newer revision, the outer notification round stops; the nested
 * publication already notified every subscriber. After editor disposal,
 * `subscribe` throws.
 */
export interface SurfaceCompositionSource {
  /** Return the current immutable snapshot without registering a listener. */
  getSnapshot(): SurfaceCompositionSnapshot;
  /** Subscribe under the synchronous notification contract described above. */
  subscribe(listener: () => void): () => void;
}

export interface SurfaceCompositionActivity {
  readonly preedit: string;
  readonly range: SurfaceCompositionRange | null;
}

/** @internal Exclusive publisher lease owned by one attached Surface. */
export interface SurfaceCompositionPublisher {
  publish(activity: SurfaceCompositionActivity | null): void;
  dispose(): void;
}

/** @internal Editor-owned composition store shared across Surface switches. */
interface SurfaceCompositionStore {
  readonly source: SurfaceCompositionSource;
  acquirePublisher(
    surface: "canvas" | "dom",
    storage: SurfaceCompositionStorage,
  ): SurfaceCompositionPublisher;
  dispose(): void;
}

interface Subscription {
  readonly listener: () => void;
}

export function createSurfaceCompositionStore(): SurfaceCompositionStore {
  let snapshot: SurfaceCompositionSnapshot = Object.freeze({
    status: "idle",
    revision: 0,
  });
  let nextSessionId = 0;
  let activePublisher: object | null = null;
  let disposed = false;
  const listeners = new Set<Subscription>();

  const publishSnapshot = (next: SurfaceCompositionSnapshot): void => {
    snapshot = next;
    for (const subscription of [...listeners]) {
      // A nested publication already notified everyone with a newer revision.
      if (snapshot !== next) {
        return;
      }
      if (!listeners.has(subscription)) {
        continue;
      }
      try {
        subscription.listener();
      } catch {
        // A read-only observer cannot break native input or Surface cleanup.
      }
    }
  };

  const publishIdleIfComposing = (): void => {
    if (snapshot.status === "composing") {
      publishSnapshot(
        Object.freeze({ status: "idle", revision: snapshot.revision + 1 }),
      );
    }
  };

  const source: SurfaceCompositionSource = Object.freeze({
    getSnapshot: () => snapshot,
    subscribe(listener: () => void): () => void {
      if (disposed) {
        throw new Error(
          "Cannot subscribe to Surface composition after the editor has been disposed",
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
    acquirePublisher(
      surface: "canvas" | "dom",
      storage: SurfaceCompositionStorage,
    ): SurfaceCompositionPublisher {
      if (disposed) {
        throw new Error(
          "Cannot acquire a Surface composition publisher after the editor has been disposed",
        );
      }
      if (activePublisher !== null) {
        throw new Error("A Surface composition publisher is already active");
      }
      const identity = {};
      activePublisher = identity;
      let sessionId: number | null = null;
      return {
        publish(activity: SurfaceCompositionActivity | null): void {
          if (activePublisher !== identity) {
            return;
          }
          if (activity === null) {
            sessionId = null;
            publishIdleIfComposing();
            return;
          }
          sessionId ??= ++nextSessionId;
          publishSnapshot(
            Object.freeze({
              status: "composing",
              revision: snapshot.revision + 1,
              sessionId,
              surface,
              storage,
              preedit: activity.preedit,
              range: freezeCompositionRange(activity.range),
            }),
          );
        },
        dispose(): void {
          if (activePublisher === identity) {
            activePublisher = null;
            publishIdleIfComposing();
          }
        },
      };
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      activePublisher = null;
      publishIdleIfComposing();
      listeners.clear();
    },
  };
}

function freezeCompositionRange(
  range: SurfaceCompositionRange | null,
): SurfaceCompositionRange | null {
  if (range === null) {
    return null;
  }
  const anchor = Object.freeze({
    key: range.anchor.key,
    offset: range.anchor.offset,
    type: range.anchor.type,
  });
  const focus =
    range.focus === range.anchor
      ? anchor
      : Object.freeze({
          key: range.focus.key,
          offset: range.focus.offset,
          type: range.focus.type,
        });
  return Object.freeze({ anchor, focus });
}
