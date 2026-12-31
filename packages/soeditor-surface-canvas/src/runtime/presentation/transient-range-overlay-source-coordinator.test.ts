import { describe, expect, it, vi } from "vitest";

import type { CanvasTransientRangeOverlaySource } from "../../extension/canvas-transient-range-overlay.js";
import { createCanvasTransientRangeOverlaySourceCoordinator } from "./transient-range-overlay-source-coordinator.js";

describe("Canvas transient range overlay source coordinator", () => {
  it("tracks dynamic source addition, removal, and source notifications", () => {
    const releases: string[] = [];
    const first = createSource("first", releases);
    const second = createSource("second", releases);
    const registry = createRegistry([first.source]);
    const onChange = vi.fn();
    const coordinator = createCanvasTransientRangeOverlaySourceCoordinator({
      ...registry.options,
      onChange,
    });

    expect(coordinator.getRevision()).toBe(0);
    first.emit();
    expect(coordinator.getRevision()).toBe(1);
    expect(onChange).toHaveBeenCalledTimes(1);

    registry.replace([first.source, second.source]);
    expect(coordinator.getRevision()).toBe(2);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(first.subscribe).toHaveBeenCalledTimes(2);
    expect(second.subscribe).toHaveBeenCalledOnce();

    registry.replace([second.source]);
    expect(coordinator.getRevision()).toBe(3);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(second.subscribe).toHaveBeenCalledTimes(2);

    first.emit();
    expect(coordinator.getRevision()).toBe(3);
    second.emit();
    expect(coordinator.getRevision()).toBe(4);
    expect(onChange).toHaveBeenCalledTimes(4);
    expect(releases).toEqual(["first:1", "second:1", "first:2"]);

    coordinator.dispose();
  });

  it("rolls back partial initial subscriptions and the registry listener", () => {
    const releases: string[] = [];
    const first = createSource("first", releases);
    const subscribeError = new Error("second subscribe failed");
    const second = createSource("second", releases, { subscribeError });
    const registry = createRegistry([first.source, second.source], releases);

    expect(() =>
      createCanvasTransientRangeOverlaySourceCoordinator({
        ...registry.options,
        onChange: () => {},
      }),
    ).toThrow(subscribeError);
    expect(releases).toEqual(["first:1", "registry"]);
    expect(registry.hasListener()).toBe(false);
    expect(first.listenerCount()).toBe(0);
  });

  it("disposes every source lease in LIFO order, then the registry, exactly once", () => {
    const releases: string[] = [];
    const cleanupError = new Error("second cleanup failed");
    const first = createSource("first", releases);
    const second = createSource("second", releases, {
      cleanupErrors: [cleanupError],
    });
    const registry = createRegistry([first.source, second.source], releases);
    const onChange = vi.fn();
    const coordinator = createCanvasTransientRangeOverlaySourceCoordinator({
      ...registry.options,
      onChange,
    });

    expect(() => coordinator.dispose()).toThrow(cleanupError);
    coordinator.dispose();

    expect(releases).toEqual(["second:1", "first:1", "registry"]);
    expect(registry.hasListener()).toBe(false);
    first.emit();
    second.emit();
    expect(coordinator.getRevision()).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });
});

function createSource(
  id: string,
  releases: string[],
  options: {
    readonly subscribeError?: Error;
    readonly cleanupErrors?: readonly Error[];
  } = {},
): {
  readonly source: CanvasTransientRangeOverlaySource;
  readonly subscribe: ReturnType<typeof vi.fn>;
  readonly emit: () => void;
  readonly listenerCount: () => number;
} {
  const listeners = new Set<() => void>();
  let subscription = 0;
  const cleanupErrors = [...(options.cleanupErrors ?? [])];
  const subscribe = vi.fn((listener: () => void): (() => void) => {
    if (options.subscribeError !== undefined) {
      throw options.subscribeError;
    }
    subscription += 1;
    const identity = `${id}:${subscription}`;
    listeners.add(listener);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      listeners.delete(listener);
      releases.push(identity);
      const cleanupError = cleanupErrors.shift();
      if (cleanupError !== undefined) {
        throw cleanupError;
      }
    };
  });
  return {
    source: {
      id,
      getSnapshot: () => [],
      subscribe,
    },
    subscribe,
    emit: () => {
      for (const listener of [...listeners]) {
        listener();
      }
    },
    listenerCount: () => listeners.size,
  };
}

function createRegistry(
  initialSources: readonly CanvasTransientRangeOverlaySource[],
  releases: string[] = [],
): {
  readonly options: {
    readonly getSources: () => readonly CanvasTransientRangeOverlaySource[];
    readonly subscribeSources: (listener: () => void) => () => void;
  };
  readonly replace: (
    sources: readonly CanvasTransientRangeOverlaySource[],
  ) => void;
  readonly hasListener: () => boolean;
} {
  let sources = initialSources;
  let registryListener: (() => void) | null = null;
  return {
    options: {
      getSources: () => sources,
      subscribeSources(listener): () => void {
        registryListener = listener;
        let active = true;
        return () => {
          if (!active) {
            return;
          }
          active = false;
          registryListener = null;
          releases.push("registry");
        };
      },
    },
    replace(nextSources): void {
      const previousSources = sources;
      sources = nextSources;
      try {
        registryListener?.();
      } catch (error) {
        sources = previousSources;
        registryListener?.();
        throw error;
      }
    },
    hasListener: () => registryListener !== null,
  };
}
