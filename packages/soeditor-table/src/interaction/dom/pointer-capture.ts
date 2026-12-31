export function asDomElement(target: EventTarget | null): Element | null {
  return target !== null &&
    typeof target === "object" &&
    "nodeType" in target &&
    (target as Node).nodeType === 1
    ? (target as Element)
    : null;
}

export function captureDomPointer(
  target: Element | null,
  pointerId: number,
): void {
  if (
    target === null ||
    !("setPointerCapture" in target) ||
    typeof target.setPointerCapture !== "function"
  ) {
    return;
  }
  try {
    target.setPointerCapture(pointerId);
  } catch {
    // Synthetic environments can expose the method without real capture.
  }
}

export function releaseDomPointer(
  target: Element | null,
  pointerId: number,
): void {
  if (
    target === null ||
    !("releasePointerCapture" in target) ||
    typeof target.releasePointerCapture !== "function"
  ) {
    return;
  }
  try {
    if (
      !("hasPointerCapture" in target) ||
      typeof target.hasPointerCapture !== "function" ||
      target.hasPointerCapture(pointerId)
    ) {
      target.releasePointerCapture(pointerId);
    }
  } catch {
    // Pointer capture may already have been released by the browser.
  }
}
