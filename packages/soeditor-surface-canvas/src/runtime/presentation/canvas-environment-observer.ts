interface CanvasEnvironmentObserverOptions {
  readonly ownerWindow: Window;
  readonly onDevicePixelRatioChange: () => void;
}

/**
 * Observe browser environment changes that can invalidate an otherwise
 * unchanged Canvas frame. ResizeObserver does not reliably fire when a window
 * moves between displays with equal CSS viewport dimensions.
 */
export function observeCanvasEnvironment(
  options: CanvasEnvironmentObserverOptions,
): () => void {
  const { ownerWindow } = options;
  let disposed = false;
  let observedDpr = readDevicePixelRatio(ownerWindow);
  let resolutionQuery: MediaQueryList | null = null;

  const removeResolutionListener = (): void => {
    if (resolutionQuery !== null) {
      resolutionQuery.removeEventListener("change", checkDevicePixelRatio);
    }
    resolutionQuery = null;
  };
  const armResolutionListener = (): void => {
    removeResolutionListener();
    if (disposed || typeof ownerWindow.matchMedia !== "function") {
      return;
    }
    resolutionQuery = ownerWindow.matchMedia(
      `(resolution: ${observedDpr}dppx)`,
    );
    resolutionQuery.addEventListener("change", checkDevicePixelRatio);
  };
  const checkDevicePixelRatio = (): void => {
    if (disposed) {
      return;
    }
    const next = readDevicePixelRatio(ownerWindow);
    if (next === observedDpr) {
      return;
    }
    observedDpr = next;
    armResolutionListener();
    options.onDevicePixelRatioChange();
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    ownerWindow.removeEventListener("resize", checkDevicePixelRatio);
    removeResolutionListener();
  };

  try {
    ownerWindow.addEventListener("resize", checkDevicePixelRatio, {
      passive: true,
    });
    armResolutionListener();
  } catch (error) {
    dispose();
    throw error;
  }

  return dispose;
}

function readDevicePixelRatio(ownerWindow: Window): number {
  const value = ownerWindow.devicePixelRatio;
  return Number.isFinite(value) && value > 0 ? value : 1;
}
