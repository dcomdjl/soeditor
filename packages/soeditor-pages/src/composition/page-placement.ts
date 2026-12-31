import type {
  CanvasFlowArtifact,
  CanvasVisualFragmentPlacement,
} from "@soeditor/surface-canvas/extension";

import type { PagesActiveEditingRegion } from "../editing/active-region.js";
import type { PageSectionStart } from "../model/page-section-start.js";

export function needsParityBlankPage(
  sectionStart: PageSectionStart,
  nextPageNumber: number,
): boolean {
  return (
    (sectionStart === "odd" && nextPageNumber % 2 === 0) ||
    (sectionStart === "even" && nextPageNumber % 2 === 1)
  );
}

/** Whether a section must be preceded by a derived parity blank page. */
export function sectionNeedsLeadingBlankPage(
  sectionStart: PageSectionStart,
  existingPageCount: number,
): boolean {
  return (
    existingPageCount > 0 &&
    needsParityBlankPage(sectionStart, existingPageCount + 1)
  );
}

export function flowPaintHeight(flow: CanvasFlowArtifact): number {
  return Math.max(flow.metrics.lineHeight, flow.metrics.blockSize);
}

/**
 * An empty linear fragment is a meaningful pagination result: it represents an
 * empty section or a physical page closed by a forced boundary. It is not,
 * however, a visual source range and therefore must not become a Scene
 * placement. Keep the page and its header/footer, while omitting only the body
 * mapping.
 */
export function createBodyPlacement(input: {
  readonly pageId: string;
  readonly placementId: string;
  readonly sectionKey: string;
  readonly flowId: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly width: number;
  readonly availableWidth: number;
  readonly availableHeight: number;
  readonly fragment?: CanvasVisualFragmentPlacement["fragment"];
  readonly selectionActivation?: CanvasVisualFragmentPlacement["selectionActivation"];
  readonly activationHint: string;
}): CanvasVisualFragmentPlacement | null {
  if (
    !Number.isFinite(input.sourceStart) ||
    !Number.isFinite(input.sourceEnd) ||
    input.sourceStart < 0 ||
    input.sourceEnd < input.sourceStart
  ) {
    throw new Error(
      `Pages section ${input.sectionKey} produced an invalid body source range ${input.sourceStart}..${input.sourceEnd}`,
    );
  }
  if (input.sourceEnd === input.sourceStart) {
    return null;
  }
  if (!Number.isFinite(input.width) || input.width <= 0) {
    throw new Error(
      `Pages section ${input.sectionKey} produced an invalid body source width ${input.width}`,
    );
  }
  if (!Number.isFinite(input.availableWidth) || input.availableWidth <= 0) {
    throw new Error(
      `Pages section ${input.sectionKey} produced an invalid body fragmentainer width ${input.availableWidth}`,
    );
  }
  if (!Number.isFinite(input.availableHeight) || input.availableHeight <= 0) {
    throw new Error(
      `Pages section ${input.sectionKey} produced an invalid body fragmentainer height ${input.availableHeight}`,
    );
  }
  const height = input.sourceEnd - input.sourceStart;
  return createPlacement({
    id: `${input.pageId}:${input.placementId}`,
    flowId: input.flowId,
    sourceX: 0,
    sourceY: input.sourceStart,
    targetX: input.targetX,
    targetY: input.targetY,
    width: input.width,
    height,
    interactionRect: Object.freeze({
      x: input.targetX,
      y: input.targetY,
      width: input.availableWidth,
      height: input.availableHeight,
    }),
    ...(input.fragment === undefined ? {} : { fragment: input.fragment }),
    selectionActivation: input.selectionActivation,
    activationHint: input.activationHint,
    ...(input.width > input.availableWidth || height > input.availableHeight
      ? {
          clip: Object.freeze({
            x: 0,
            y: 0,
            width: Math.min(input.width, input.availableWidth),
            height: Math.min(height, input.availableHeight),
          }),
          overflow: "clip" as const,
        }
      : {}),
  });
}

export function createPlacement(input: {
  readonly activationHint?: string;
  readonly interactionRect?: CanvasVisualFragmentPlacement["interactionRect"];
  readonly id: string;
  readonly flowId: string;
  readonly sourceX: number;
  readonly sourceY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly width: number;
  readonly height: number;
  readonly clip?: NonNullable<CanvasVisualFragmentPlacement["clip"]>;
  readonly overflow?: CanvasVisualFragmentPlacement["overflow"];
  readonly fragment?: CanvasVisualFragmentPlacement["fragment"];
  readonly selectionActivation?: CanvasVisualFragmentPlacement["selectionActivation"];
}): CanvasVisualFragmentPlacement {
  return Object.freeze({
    id: input.id,
    ...(input.interactionRect === undefined
      ? {}
      : { interactionRect: input.interactionRect }),
    ...(input.activationHint === undefined
      ? {}
      : { activationHint: input.activationHint }),
    fragmentId: input.id,
    flowId: input.flowId,
    ...(input.fragment === undefined ? {} : { fragment: input.fragment }),
    ...(input.selectionActivation === undefined
      ? {}
      : { selectionActivation: input.selectionActivation }),
    sourceRect: Object.freeze({
      x: input.sourceX,
      y: input.sourceY,
      width: input.width,
      height: input.height,
    }),
    ...(input.clip === undefined
      ? {}
      : { clip: Object.freeze({ ...input.clip }) }),
    ...(input.overflow === undefined ? {} : { overflow: input.overflow }),
    rect: Object.freeze({
      x: input.targetX,
      y: input.targetY,
      width: input.width,
      height: input.height,
    }),
  });
}

export function selectionActivationFor(
  active: PagesActiveEditingRegion,
  sectionKey: string,
  region: "body" | "header" | "footer",
  templateId?: string,
): CanvasVisualFragmentPlacement["selectionActivation"] {
  if (region === "body") {
    return active.kind === "body" ? undefined : "double-click";
  }
  if (templateId === undefined) {
    throw new Error(
      `Pages ${region} placement must declare its section-local template identity`,
    );
  }
  return active.kind === region &&
    active.sectionKey === sectionKey &&
    active.templateId === templateId
    ? undefined
    : "double-click";
}
