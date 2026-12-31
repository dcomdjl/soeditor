export interface DomGeometryScheduler {
  /** Coalesce one geometry synchronization into the next visual turn. */
  readonly request: () => void;
  /** Invalidate work scheduled against a previous root/Document authority. */
  readonly reset: () => void;
  readonly dispose: () => void;
}

/**
 * Small Table-owned primitive for DOM geometry invalidation.
 *
 * It owns no Table state and does not inspect DOM geometry. Controllers keep
 * authority; this primitive only coalesces callbacks and rejects stale work
 * after a root switch or disposal.
 */
export function createDomGeometryScheduler(
  resolveView: () => Window | null | undefined,
  synchronize: () => void,
): DomGeometryScheduler {
  let generation = 0;
  let scheduledGeneration: number | null = null;
  let disposed = false;
  let cancelFrame: (() => void) | null = null;

  const reset = (): void => {
    generation += 1;
    scheduledGeneration = null;
    const cancel = cancelFrame;
    cancelFrame = null;
    cancel?.();
  };

  const request = () => {
    if (disposed || scheduledGeneration === generation) {
      return;
    }
    const requestedGeneration = generation;
    scheduledGeneration = requestedGeneration;
    const run = () => {
      if (scheduledGeneration === requestedGeneration) {
        scheduledGeneration = null;
        cancelFrame = null;
      }
      if (disposed || generation !== requestedGeneration) {
        return;
      }
      synchronize();
    };
    const view = resolveView();
    if (view?.requestAnimationFrame !== undefined) {
      const frame = view.requestAnimationFrame(run);
      cancelFrame = () => view.cancelAnimationFrame(frame);
    } else {
      queueMicrotask(run);
    }
  };

  return Object.freeze({
    request,
    reset,
    dispose() {
      disposed = true;
      reset();
    },
  });
}
