import type { LayoutRect, CanvasVisualTarget } from "@soeditor/render-kernel";

const LEAF_SIZE = 8;

interface SpatialEntry<T> {
  readonly value: T;
  readonly order: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface SpatialBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface SpatialBranch<T> extends SpatialBounds {
  readonly minimumOrder: number;
  readonly entries?: readonly SpatialEntry<T>[];
  readonly leftChild?: SpatialBranch<T>;
  readonly rightChild?: SpatialBranch<T>;
}

interface CanvasRectSpatialIndex<T> {
  itemsIntersecting(rect: LayoutRect): readonly T[];
  firstItemIntersecting(rect: LayoutRect): T | null;
  nearestItem(x: number, y: number): T | null;
}

interface CanvasTargetSpatialIndex {
  targetsIntersecting(rect: LayoutRect): readonly CanvasVisualTarget[];
  nearestTarget(x: number, y: number): CanvasVisualTarget | null;
  nearestTargetToVerticalCenter(y: number): CanvasVisualTarget | null;
  hasTarget(id: string): boolean;
}

/**
 * Immutable bounding-volume hierarchy for one accepted target plan.
 *
 * Plans may contain arbitrary two-dimensional product layouts, so a simple
 * vertical binary search is not sufficient for exact pointer-nearest queries.
 * The hierarchy keeps both viewport intersection and nearest-target lookup
 * sublinear for ordinary non-overlapping page/continuous arrangements while
 * retaining exact behavior for overlapping targets.
 */
export function createCanvasTargetSpatialIndex(
  targets: readonly CanvasVisualTarget[],
): CanvasTargetSpatialIndex {
  const spatialIndex = createCanvasRectSpatialIndex(
    targets,
    (target) => target.rect,
  );
  const targetIds = new Set(targets.map((target) => target.id));
  const centerGroups = createVerticalCenterGroups(targets);

  return Object.freeze({
    targetsIntersecting(rect: LayoutRect): readonly CanvasVisualTarget[] {
      return spatialIndex.itemsIntersecting(rect);
    },

    nearestTarget(x: number, y: number): CanvasVisualTarget | null {
      return spatialIndex.nearestItem(x, y);
    },

    nearestTargetToVerticalCenter(y: number): CanvasVisualTarget | null {
      return nearestVerticalCenter(centerGroups, y);
    },

    hasTarget(id: string): boolean {
      return targetIds.has(id);
    },
  });
}

interface VerticalCenterGroup {
  readonly center: number;
  readonly target: CanvasVisualTarget;
  readonly order: number;
}

function createVerticalCenterGroups(
  targets: readonly CanvasVisualTarget[],
): readonly VerticalCenterGroup[] {
  const entries = targets
    .map((target, order) => ({
      center: target.rect.y + target.rect.height / 2,
      target,
      order,
    }))
    .sort(
      (left, right) => left.center - right.center || left.order - right.order,
    );
  const groups: VerticalCenterGroup[] = [];
  for (const entry of entries) {
    if (groups.at(-1)?.center !== entry.center) {
      groups.push(Object.freeze(entry));
    }
  }
  return Object.freeze(groups);
}

function nearestVerticalCenter(
  groups: readonly VerticalCenterGroup[],
  y: number,
): CanvasVisualTarget | null {
  if (groups.length === 0) {
    return null;
  }
  let low = 0;
  let high = groups.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (groups[middle]!.center < y) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const before = groups[low - 1];
  const after = groups[low];
  if (before === undefined) {
    return after?.target ?? null;
  }
  if (after === undefined) {
    return before.target;
  }
  const beforeDistance = Math.abs(before.center - y);
  const afterDistance = Math.abs(after.center - y);
  if (beforeDistance !== afterDistance) {
    return beforeDistance < afterDistance ? before.target : after.target;
  }
  return before.order < after.order ? before.target : after.target;
}

export function createCanvasRectSpatialIndex<T>(
  values: readonly T[],
  rectForValue: (value: T) => LayoutRect,
): CanvasRectSpatialIndex<T> {
  const entries = values.map((value, order) => {
    const { x, y, width, height } = rectForValue(value);
    return Object.freeze({
      value,
      order,
      left: x,
      top: y,
      right: x + width,
      bottom: y + height,
    });
  });
  const root = buildBranch(entries);

  return Object.freeze({
    itemsIntersecting(rect: LayoutRect): readonly T[] {
      if (root === null) {
        return Object.freeze([]);
      }
      const query = Object.freeze({
        left: rect.x,
        top: rect.y,
        right: rect.x + rect.width,
        bottom: rect.y + rect.height,
      });
      const matches: SpatialEntry<T>[] = [];
      collectIntersecting(root, query, matches);
      matches.sort((left, right) => left.order - right.order);
      return Object.freeze(matches.map((entry) => entry.value));
    },

    firstItemIntersecting(rect: LayoutRect): T | null {
      if (root === null) {
        return null;
      }
      const query = boundsForRect(rect);
      return findFirstIntersecting(root, query, null)?.value ?? null;
    },

    nearestItem(x: number, y: number): T | null {
      if (root === null) {
        return null;
      }
      const nearest = findNearest(root, x, y, null);
      return nearest?.entry.value ?? null;
    },
  });
}

function buildBranch<T>(
  sourceEntries: readonly SpatialEntry<T>[],
): SpatialBranch<T> | null {
  if (sourceEntries.length === 0) {
    return null;
  }
  const bounds = boundsForEntries(sourceEntries);
  if (sourceEntries.length <= LEAF_SIZE) {
    return Object.freeze({
      ...bounds,
      minimumOrder: Math.min(...sourceEntries.map((entry) => entry.order)),
      entries: Object.freeze([...sourceEntries]),
    });
  }

  const horizontalSpan = bounds.right - bounds.left;
  const verticalSpan = bounds.bottom - bounds.top;
  const entries = [...sourceEntries].sort((left, right) => {
    const leftCenter =
      horizontalSpan >= verticalSpan
        ? left.left + left.right
        : left.top + left.bottom;
    const rightCenter =
      horizontalSpan >= verticalSpan
        ? right.left + right.right
        : right.top + right.bottom;
    return leftCenter - rightCenter || left.order - right.order;
  });
  const middle = Math.floor(entries.length / 2);
  const leftChild = buildBranch(entries.slice(0, middle))!;
  const rightChild = buildBranch(entries.slice(middle))!;
  return Object.freeze({
    ...bounds,
    minimumOrder: Math.min(leftChild.minimumOrder, rightChild.minimumOrder),
    leftChild,
    rightChild,
  });
}

function boundsForRect(rect: LayoutRect): SpatialBounds {
  return Object.freeze({
    left: rect.x,
    top: rect.y,
    right: rect.x + rect.width,
    bottom: rect.y + rect.height,
  });
}

function boundsForEntries<T>(
  entries: readonly SpatialEntry<T>[],
): SpatialBounds {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const entry of entries) {
    left = Math.min(left, entry.left);
    top = Math.min(top, entry.top);
    right = Math.max(right, entry.right);
    bottom = Math.max(bottom, entry.bottom);
  }
  return Object.freeze({ left, top, right, bottom });
}

function collectIntersecting<T>(
  branch: SpatialBranch<T>,
  query: SpatialBounds,
  matches: SpatialEntry<T>[],
): void {
  if (!boundsIntersect(branch, query)) {
    return;
  }
  if (branch.entries !== undefined) {
    for (const entry of branch.entries) {
      if (boundsIntersect(entry, query)) {
        matches.push(entry);
      }
    }
    return;
  }
  if (branch.leftChild !== undefined) {
    collectIntersecting(branch.leftChild, query, matches);
  }
  if (branch.rightChild !== undefined) {
    collectIntersecting(branch.rightChild, query, matches);
  }
}

function findFirstIntersecting<T>(
  branch: SpatialBranch<T>,
  query: SpatialBounds,
  current: SpatialEntry<T> | null,
): SpatialEntry<T> | null {
  if (
    !boundsIntersect(branch, query) ||
    (current !== null && branch.minimumOrder >= current.order)
  ) {
    return current;
  }
  if (branch.entries !== undefined) {
    let first = current;
    for (const entry of branch.entries) {
      if (
        boundsIntersect(entry, query) &&
        (first === null || entry.order < first.order)
      ) {
        first = entry;
      }
    }
    return first;
  }
  const leftChild = branch.leftChild;
  const rightChild = branch.rightChild;
  if (leftChild === undefined || rightChild === undefined) {
    return current;
  }
  const firstBranch =
    leftChild.minimumOrder <= rightChild.minimumOrder ? leftChild : rightChild;
  const secondBranch = firstBranch === leftChild ? rightChild : leftChild;
  return findFirstIntersecting(
    secondBranch,
    query,
    findFirstIntersecting(firstBranch, query, current),
  );
}

function boundsIntersect(left: SpatialBounds, right: SpatialBounds): boolean {
  return (
    left.right >= right.left &&
    left.left <= right.right &&
    left.bottom >= right.top &&
    left.top <= right.bottom
  );
}

interface NearestEntry<T> {
  readonly entry: SpatialEntry<T>;
  readonly distance: number;
}

function findNearest<T>(
  branch: SpatialBranch<T>,
  x: number,
  y: number,
  current: NearestEntry<T> | null,
): NearestEntry<T> | null {
  if (current !== null && distanceToBounds(branch, x, y) > current.distance) {
    return current;
  }
  if (branch.entries !== undefined) {
    let nearest = current;
    for (const entry of branch.entries) {
      const distance = distanceToBounds(entry, x, y);
      if (
        nearest === null ||
        distance < nearest.distance ||
        (distance === nearest.distance && entry.order < nearest.entry.order)
      ) {
        nearest = { entry, distance };
      }
    }
    return nearest;
  }

  const leftChild = branch.leftChild;
  const rightChild = branch.rightChild;
  if (leftChild === undefined || rightChild === undefined) {
    return current;
  }
  const leftDistance = distanceToBounds(leftChild, x, y);
  const rightDistance = distanceToBounds(rightChild, x, y);
  const first = leftDistance <= rightDistance ? leftChild : rightChild;
  const second = first === leftChild ? rightChild : leftChild;
  return findNearest(second, x, y, findNearest(first, x, y, current));
}

function distanceToBounds(bounds: SpatialBounds, x: number, y: number): number {
  const dx =
    x < bounds.left ? bounds.left - x : x > bounds.right ? x - bounds.right : 0;
  const dy =
    y < bounds.top ? bounds.top - y : y > bounds.bottom ? y - bounds.bottom : 0;
  return dx * dx + dy * dy;
}
