import type { GraphicsColor } from "@soeditor/render-kernel";

// Low-cost guards for values that would otherwise reach CanvasKit WASM as
// NaN/Infinity, negative sizes or out-of-range colors.

export function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be finite, received ${value}`);
  }
}

export function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `${label} must be finite and non-negative, received ${value}`,
    );
  }
}

export function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(
      `${label} must be finite and positive, received ${value}`,
    );
  }
}

export function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(
      `${label} must be a positive safe integer, received ${value}`,
    );
  }
}

export function assertColor(color: GraphicsColor): void {
  for (const channel of ["red", "green", "blue", "alpha"] as const) {
    const value = color[channel];
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new RangeError(
        `Graphics color ${channel} must be in [0, 1], received ${value}`,
      );
    }
  }
}
