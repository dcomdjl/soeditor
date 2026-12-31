import type { CanvasTransientRangeOverlaySource } from "../../extension/canvas-transient-range-overlay.js";

interface CanvasTransientRangeOverlaySourceCoordinatorOptions {
  readonly getSources: () => readonly CanvasTransientRangeOverlaySource[];
  readonly subscribeSources: (listener: () => void) => () => void;
  readonly onChange: () => void;
}

/**
 * Follow the dynamic transient-range source registry. The only retained state
 * is a monotonic change revision; consumers derive paint data on demand.
 */
export function createCanvasTransientRangeOverlaySourceCoordinator(
  options: CanvasTransientRangeOverlaySourceCoordinatorOptions,
): { getRevision(): number; dispose(): void } {
  let disposed = false;
  let revision = 0;
  let generation = 0;
  let releases: (() => void)[] = [];
  let releaseRegistry: (() => void) | undefined;

  const releaseSources = (): void => {
    generation += 1;
    const errors = releases.reverse().flatMap((release) => {
      try {
        release();
        return [];
      } catch (error) {
        return [error];
      }
    });
    releases = [];
    if (errors.length > 0) throw errors[0];
  };
  const subscribeSources = (): void => {
    releaseSources();
    const current = generation;
    const onSourceChange = (): void => {
      if (disposed || generation !== current) return;
      revision += 1;
      options.onChange();
    };
    try {
      for (const source of options.getSources()) {
        releases.push(source.subscribe(onSourceChange));
      }
    } catch (error) {
      releaseSources();
      throw error;
    }
  };
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    try {
      releaseSources();
    } finally {
      releaseRegistry?.();
    }
  };

  try {
    releaseRegistry = options.subscribeSources(() => {
      if (disposed) return;
      revision += 1;
      subscribeSources();
      options.onChange();
    });
    subscribeSources();
  } catch (error) {
    dispose();
    throw error;
  }
  return { getRevision: () => revision, dispose };
}
