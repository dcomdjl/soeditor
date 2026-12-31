/** Shared overlay view helpers for the DOM Controls/Resize portals. */

export function setDomRect(
  element: HTMLElement,
  rect: Readonly<{
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  }>,
): void {
  element.style.left = `${rect.left}px`;
  element.style.top = `${rect.top}px`;
  element.style.width = `${rect.width}px`;
  element.style.height = `${rect.height}px`;
}

export interface TableDomDatasetTargetConfig {
  readonly selector: string;
  readonly axisAttribute: "resizeAxis" | "controlAxis";
  readonly indexAttribute: "trackIndex" | "controlIndex";
  readonly keyAttribute: "tableKey" | "cellKey";
}

export interface TableDomDatasetTarget {
  readonly element: HTMLElement;
  readonly axis: "column" | "row";
  readonly trackIndex: number;
  readonly key: string;
}

/**
 * Resolve a pointer/event target against an owning dataset element and
 * validate its parseable contract in one place: legal axis, non-negative safe
 * integer track index and a non-empty key attribute.
 */
export function resolveTableDomDatasetTarget(
  target: EventTarget | null,
  config: TableDomDatasetTargetConfig,
): TableDomDatasetTarget | null {
  const element = closestDatasetElement(target, config.selector);
  if (element === null) {
    return null;
  }
  const axis = element.dataset[config.axisAttribute];
  const trackIndex = Number(element.dataset[config.indexAttribute]);
  const key = element.dataset[config.keyAttribute];
  if (
    (axis !== "column" && axis !== "row") ||
    !Number.isSafeInteger(trackIndex) ||
    trackIndex < 0 ||
    key === undefined ||
    key.length === 0
  ) {
    return null;
  }
  return { element, axis, trackIndex, key };
}

function closestDatasetElement(
  target: EventTarget | null,
  selector: string,
): HTMLElement | null {
  return target !== null &&
    typeof target === "object" &&
    "closest" in target &&
    typeof target.closest === "function"
    ? (target as Element).closest<HTMLElement>(selector)
    : null;
}
