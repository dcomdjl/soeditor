import { getCanvasFlowVisualExtents } from "@soeditor/render-kernel";
import type {
  CanvasFlowArtifact,
  CanvasPlacementPlan,
  CanvasVisualTarget,
  CanvasLinearFlowFragmentationArtifact,
} from "@soeditor/render-kernel";

const GEOMETRY_EPSILON = 0.001;

interface ContinuousCanvasPlanContext {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

/**
 * Map canonical linear-flow fragments to scroll-space targets.
 *
 * Break selection, structural units, forced boundaries and overflow recovery
 * belong entirely to the fragmentation artifact. Stable visual overflow is
 * consumed through the Kernel-owned flow visual-extents sidecar; arrangement
 * never imports paint helpers and visual overflow never becomes source or
 * fragmentation authority.
 */
export function createContinuousCanvasPlan(
  flows: readonly CanvasFlowArtifact[],
  fragmentation: CanvasLinearFlowFragmentationArtifact | null,
  context: ContinuousCanvasPlanContext,
): CanvasPlacementPlan {
  if (flows.length > 1) {
    throw new Error("Core continuous arrangement requires exactly one flow");
  }
  const flow = flows[0];
  if (flow === undefined) {
    if (fragmentation !== null) {
      throw new Error(
        "Core continuous arrangement cannot place fragmentation without a flow",
      );
    }
    return Object.freeze({
      width: context.viewportWidth,
      height: context.viewportHeight,
      targets: Object.freeze([]),
    });
  }
  if (
    fragmentation === null ||
    fragmentation.flowId !== flow.id ||
    fragmentation.flow !== flow
  ) {
    throw new Error(
      `Core continuous arrangement requires current fragmentation for flow ${flow.id}`,
    );
  }
  if (!fragmentation.completed || fragmentation.nextCursor !== null) {
    throw new Error(
      `Core continuous arrangement requires complete fragmentation for flow ${flow.id}`,
    );
  }

  if (
    fragmentation.fragments.some(
      (fragment) => fragment.layoutFragment !== undefined,
    )
  ) {
    return createFragmentLayoutContinuousPlan(flow, fragmentation, context);
  }

  const visualBounds = getCanvasFlowVisualExtents(flow).bounds;
  const visualInlineStartInset = Math.max(0, -visualBounds.x);
  const visualBlockStartInset = Math.max(0, -visualBounds.y);
  const visualRight = Math.max(
    flow.metrics.inlineSize,
    visualBounds.x + visualBounds.width,
  );
  const visualBottom = Math.max(
    flow.metrics.blockSize,
    visualBounds.y + visualBounds.height,
  );
  const width = Math.max(
    context.viewportWidth,
    visualInlineStartInset + visualRight,
  );
  const height = Math.max(
    context.viewportHeight,
    visualBlockStartInset + visualBottom,
  );
  const targets: CanvasVisualTarget[] = fragmentation.fragments.map(
    (fragment, index) => {
      const nextFragment = fragmentation.fragments[index + 1];
      // Canonical fragments own every semantic break. The visual slice may
      // additionally absorb layout slack before the first fragment, between
      // adjacent fragments, or after the final fragment so scroll-space
      // hit-testing still covers the entire flow extent without inventing a
      // second break-selection algorithm here.
      const sourceStart = index === 0 ? 0 : fragment.sourceStart;
      const sourceEnd = nextFragment?.sourceStart ?? flow.metrics.blockSize;
      const fragmentHeight = sourceEnd - sourceStart;
      const targetHeight =
        (index === 0 ? visualBlockStartInset : 0) +
        (nextFragment === undefined
          ? Math.max(fragmentHeight, visualBottom - sourceStart)
          : fragmentHeight);
      if (
        !Number.isFinite(fragment.sourceStart) ||
        !Number.isFinite(fragment.sourceEnd) ||
        !Number.isFinite(sourceStart) ||
        !Number.isFinite(sourceEnd) ||
        fragment.sourceStart < 0 ||
        sourceStart < 0 ||
        sourceStart > fragment.sourceStart ||
        sourceEnd + GEOMETRY_EPSILON < fragment.sourceEnd ||
        sourceEnd > flow.metrics.blockSize + GEOMETRY_EPSILON ||
        fragmentHeight <= 0
      ) {
        throw new Error(
          `Core continuous fragment ${fragment.id} has invalid source range ${fragment.sourceStart}..${fragment.sourceEnd} within visual slice ${sourceStart}..${sourceEnd}`,
        );
      }
      const targetId = fragment.fragmentainer.id;
      const placementId = `${fragment.id}:placement`;
      return Object.freeze({
        id: targetId,
        kind: "continuous",
        rect: Object.freeze({
          x: 0,
          y: index === 0 ? 0 : visualBlockStartInset + sourceStart,
          width,
          height: targetHeight,
        }),
        placements: Object.freeze([
          Object.freeze({
            id: placementId,
            fragmentId: fragment.id,
            flowId: flow.id,
            sourceRect: Object.freeze({
              x: 0,
              y: sourceStart,
              width: flow.metrics.inlineSize,
              height: fragmentHeight,
            }),
            rect: Object.freeze({
              x: visualInlineStartInset,
              y: index === 0 ? visualBlockStartInset : 0,
              width: flow.metrics.inlineSize,
              height: fragmentHeight,
            }),
          }),
        ]),
      });
    },
  );
  return Object.freeze({
    width,
    height,
    targets: Object.freeze(targets),
  });
}

function createFragmentLayoutContinuousPlan(
  flow: CanvasFlowArtifact,
  fragmentation: CanvasLinearFlowFragmentationArtifact,
  context: ContinuousCanvasPlanContext,
): CanvasPlacementPlan {
  const bounds = getCanvasFlowVisualExtents(flow).bounds;
  const leftInset = Math.max(0, -bounds.x);
  const topInset = Math.max(0, -bounds.y);
  const width = Math.max(
    context.viewportWidth,
    leftInset + Math.max(flow.metrics.inlineSize, bounds.x + bounds.width),
  );
  let y = 0;
  const targets = fragmentation.fragments.map((fragment, index) => {
    const first = index === 0;
    const last = index === fragmentation.fragments.length - 1;
    const layout = fragment.layoutFragment;
    const sourceStart = layout === undefined ? fragment.sourceStart : 0;
    const contentHeight =
      layout?.height ?? fragment.sourceEnd - fragment.sourceStart;
    const leading = first ? topInset + fragment.sourceStart : 0;
    const trailing = last
      ? Math.max(
          0,
          Math.max(flow.metrics.blockSize, bounds.y + bounds.height) -
            fragment.sourceEnd,
        )
      : 0;
    const height = leading + contentHeight + trailing;
    const target: CanvasVisualTarget = Object.freeze({
      id: fragment.fragmentainer.id,
      kind: "continuous",
      rect: Object.freeze({ x: 0, y, width, height }),
      placements: Object.freeze([
        Object.freeze({
          id: `${fragment.id}:placement`,
          fragmentId: fragment.id,
          flowId: flow.id,
          ...(layout === undefined ? {} : { fragment: layout }),
          sourceRect: Object.freeze({
            x: 0,
            y: sourceStart,
            width: layout?.width ?? flow.metrics.inlineSize,
            height: contentHeight,
          }),
          rect: Object.freeze({
            x: leftInset,
            y: leading,
            width: layout?.width ?? flow.metrics.inlineSize,
            height: contentHeight,
          }),
        }),
      ]),
    });
    y += height;
    return target;
  });
  return Object.freeze({
    width,
    height: Math.max(context.viewportHeight, y),
    targets: Object.freeze(targets),
  });
}
