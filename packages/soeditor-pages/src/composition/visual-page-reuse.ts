import type {
  CanvasBoxShadow,
  CanvasTargetBorder,
  CanvasVisualFragmentPlacement,
  CanvasVisualTarget,
} from "@soeditor/surface-canvas/extension";

import type { VisualPage } from "./pages-compose-types.js";

export function reuseVisualPages(
  pages: readonly VisualPage[],
  previousPages: readonly VisualPage[],
): {
  readonly pages: readonly VisualPage[];
  readonly reusedPages: number;
} {
  if (previousPages.length === 0 || pages.length === 0) {
    return Object.freeze({
      pages: Object.freeze([...pages]),
      reusedPages: 0,
    });
  }
  const previousById = new Map(previousPages.map((page) => [page.id, page]));
  let reusedPages = 0;
  const acceptedPages = pages.map((page) => {
    const previous = previousById.get(page.id);
    if (previous !== undefined && visualPagesEqual(previous, page)) {
      reusedPages += 1;
      return previous;
    }
    return page;
  });
  return Object.freeze({
    pages: Object.freeze(acceptedPages),
    reusedPages,
  });
}

function visualPagesEqual(left: VisualPage, right: VisualPage): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.pageNumber === right.pageNumber &&
      left.logicalPageNumber === right.logicalPageNumber &&
      left.formattedPageNumber === right.formattedPageNumber &&
      left.sectionKey === right.sectionKey &&
      left.sectionIndex === right.sectionIndex &&
      left.sectionPageNumber === right.sectionPageNumber &&
      left.formattedSectionPageNumber === right.formattedSectionPageNumber &&
      left.isBlank === right.isBlank &&
      left.templateId === right.templateId &&
      left.bodySourceStart === right.bodySourceStart &&
      left.bodySourceEnd === right.bodySourceEnd &&
      visualTargetsEqual(left.target, right.target))
  );
}

function visualTargetsEqual(
  left: CanvasVisualTarget,
  right: CanvasVisualTarget,
): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.kind === right.kind &&
      left.ariaLabel === right.ariaLabel &&
      rectsEqual(left.rect, right.rect) &&
      appearancesEqual(left.appearance, right.appearance) &&
      left.placements.length === right.placements.length &&
      left.placements.every((placement, index) => {
        const candidate = right.placements[index];
        return candidate !== undefined && placementsEqual(placement, candidate);
      }))
  );
}

function placementsEqual(
  left: CanvasVisualFragmentPlacement,
  right: CanvasVisualFragmentPlacement,
): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.flowId === right.flowId &&
      left.fragmentId === right.fragmentId &&
      // A receipt is bound to its exact immutable flow revision. Equal
      // geometry/fingerprint cannot authorize reusing the previous receipt.
      left.fragment === right.fragment &&
      left.selectionActivation === right.selectionActivation &&
      left.activationHint === right.activationHint &&
      optionalRectsEqual(left.interactionRect, right.interactionRect) &&
      rectsEqual(left.sourceRect, right.sourceRect) &&
      optionalRectsEqual(left.clip, right.clip) &&
      left.overflow === right.overflow &&
      rectsEqual(left.rect, right.rect) &&
      sourceOwnershipEqual(left.sourceOwnership, right.sourceOwnership) &&
      textReplacementsEqual(left.textReplacements, right.textReplacements))
  );
}

function appearancesEqual(
  left: CanvasVisualTarget["appearance"],
  right: CanvasVisualTarget["appearance"],
): boolean {
  return (
    left === right ||
    (left?.background === right?.background &&
      labelsEqual(left?.labels, right?.labels) &&
      bordersEqual(left?.border, right?.border) &&
      decorationsEqual(left?.decorations, right?.decorations) &&
      boxShadowsEqual(left?.boxShadows, right?.boxShadows))
  );
}

function decorationsEqual(
  left: NonNullable<CanvasVisualTarget["appearance"]>["decorations"],
  right: NonNullable<CanvasVisualTarget["appearance"]>["decorations"],
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return (
    a.length === b.length &&
    a.every(
      (item, index) =>
        item.color === b[index]!.color &&
        item.layer === b[index]!.layer &&
        item.opacity === b[index]!.opacity &&
        rectsEqual(item.rect, b[index]!.rect),
    )
  );
}

function bordersEqual(
  left: CanvasTargetBorder | undefined,
  right: CanvasTargetBorder | undefined,
): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.color === right.color &&
      left.width === right.width)
  );
}

function boxShadowsEqual(
  left: readonly CanvasBoxShadow[] | undefined,
  right: readonly CanvasBoxShadow[] | undefined,
): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.length === right.length &&
      left.every((shadow, index) => {
        const candidate = right[index];
        return (
          candidate !== undefined &&
          shadow.color === candidate.color &&
          shadow.offsetX === candidate.offsetX &&
          shadow.offsetY === candidate.offsetY &&
          shadow.blurRadius === candidate.blurRadius &&
          shadow.spreadRadius === candidate.spreadRadius
        );
      }))
  );
}

function textReplacementsEqual(
  left: CanvasVisualFragmentPlacement["textReplacements"],
  right: CanvasVisualFragmentPlacement["textReplacements"],
): boolean {
  return (
    left === right ||
    (left?.length === right?.length &&
      left?.every((replacement, index) => {
        const candidate = right?.[index];
        return (
          candidate !== undefined &&
          replacement.atomKey === candidate.atomKey &&
          replacement.text === candidate.text &&
          replacement.alignment === candidate.alignment
        );
      }) === true)
  );
}

function sourceOwnershipEqual(
  left: CanvasVisualFragmentPlacement["sourceOwnership"],
  right: CanvasVisualFragmentPlacement["sourceOwnership"],
): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.length === right.length &&
      left.every((owner, ownerIndex) => {
        const candidateOwner = right[ownerIndex];
        return (
          candidateOwner !== undefined &&
          owner.ownerKey === candidateOwner.ownerKey &&
          owner.sourceRanges.length === candidateOwner.sourceRanges.length &&
          owner.sourceRanges.every((range, rangeIndex) => {
            const candidateRange = candidateOwner.sourceRanges[rangeIndex];
            return (
              candidateRange !== undefined &&
              range.key === candidateRange.key &&
              range.type === candidateRange.type &&
              range.start === candidateRange.start &&
              range.end === candidateRange.end &&
              range.sourceStart === candidateRange.sourceStart &&
              range.sourceEnd === candidateRange.sourceEnd &&
              range.mapping === candidateRange.mapping &&
              range.boundaryEdge === candidateRange.boundaryEdge
            );
          })
        );
      }))
  );
}

function optionalRectsEqual(
  left: CanvasVisualFragmentPlacement["clip"],
  right: CanvasVisualFragmentPlacement["clip"],
): boolean {
  return (
    left === right ||
    (left !== undefined && right !== undefined && rectsEqual(left, right))
  );
}

function rectsEqual(
  left: CanvasVisualFragmentPlacement["rect"],
  right: CanvasVisualFragmentPlacement["rect"],
): boolean {
  return (
    left === right ||
    (left.x === right.x &&
      left.y === right.y &&
      left.width === right.width &&
      left.height === right.height)
  );
}

function labelsEqual(
  left: NonNullable<CanvasVisualTarget["appearance"]>["labels"],
  right: NonNullable<CanvasVisualTarget["appearance"]>["labels"],
): boolean {
  const a = left ?? [],
    b = right ?? [];
  return (
    a.length === b.length &&
    a.every(
      (label, i) =>
        label.text === b[i]!.text &&
        label.x === b[i]!.x &&
        label.y === b[i]!.y &&
        label.placement === b[i]!.placement &&
        label.color === b[i]!.color &&
        label.background === b[i]!.background,
    )
  );
}
