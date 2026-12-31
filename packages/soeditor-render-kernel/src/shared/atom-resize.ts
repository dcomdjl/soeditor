export type AtomResizeDirection =
  "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
export interface AtomResizeLimits {
  readonly minimumWidth: number;
  readonly minimumHeight: number;
  readonly maximumWidth?: number;
  readonly maximumHeight?: number;
  readonly preserveAspectRatio?: boolean;
}
/** Resolve effective aspect-ratio lock for a handle with optional Shift toggle. */
export function resolveAtomResizePreserveAspectRatio(
  preserveAspectRatio: boolean | undefined,
  shiftKey = false,
): boolean {
  const locked = preserveAspectRatio === true;
  return shiftKey ? !locked : locked;
}
/** Resolve a pointer delta using the initial accepted size and product limits. */
export function resolveAtomResizeDimensions(
  initialWidth: number,
  initialHeight: number,
  deltaX: number,
  deltaY: number,
  config: AtomResizeLimits,
  handle: AtomResizeDirection = "se",
  shiftKey = false,
): Readonly<{ width: number; height: number }> | null {
  deltaX *= handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
  deltaY *= handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
  if (deltaX === 0 && deltaY === 0) {
    return Object.freeze({ width: initialWidth, height: initialHeight });
  }
  const maximumWidth = config.maximumWidth ?? Number.MAX_VALUE;
  const maximumHeight = config.maximumHeight ?? Number.MAX_VALUE;
  let width: number;
  let height: number;
  if (
    resolveAtomResizePreserveAspectRatio(config.preserveAspectRatio, shiftKey)
  ) {
    const ratio = initialWidth / initialHeight;
    const minimumAspectWidth = Math.max(
      config.minimumWidth,
      config.minimumHeight * ratio,
    );
    const maximumAspectWidth = Math.min(maximumWidth, maximumHeight * ratio);
    if (
      !Number.isFinite(ratio) ||
      ratio <= 0 ||
      minimumAspectWidth > maximumAspectWidth
    ) {
      return null;
    }
    // Solve in target dimensions: scales can overflow for legal subnormal
    // initial sizes even when the requested result is an ordinary finite box.
    const requestedWidth =
      Math.abs(deltaX) >= Math.abs(deltaY) * ratio
        ? initialWidth + deltaX
        : (initialHeight + deltaY) * ratio;
    width = Math.min(
      maximumAspectWidth,
      Math.max(minimumAspectWidth, requestedWidth),
    );
    // Roundoff in the ratio division must not escape the declared height floor.
    height = Math.min(
      maximumHeight,
      Math.max(config.minimumHeight, width / ratio),
    );
  } else {
    width = Math.min(
      maximumWidth,
      Math.max(config.minimumWidth, initialWidth + deltaX),
    );
    height = Math.min(
      maximumHeight,
      Math.max(config.minimumHeight, initialHeight + deltaY),
    );
  }
  return Number.isFinite(width) && Number.isFinite(height)
    ? Object.freeze({ width, height })
    : null;
}

export function atomResizeCursor(
  handle: AtomResizeDirection,
): "nwse-resize" | "nesw-resize" | "ew-resize" | "ns-resize" {
  return handle === "n" || handle === "s"
    ? "ns-resize"
    : handle === "e" || handle === "w"
      ? "ew-resize"
      : handle === "ne" || handle === "sw"
        ? "nesw-resize"
        : "nwse-resize";
}
