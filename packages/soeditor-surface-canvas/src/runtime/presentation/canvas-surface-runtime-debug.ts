import {
  getCanvasFlowLayout,
  editableBlocksInBlocks,
} from "@soeditor/render-kernel";
import type { LayoutRect, CanvasSceneModel } from "@soeditor/render-kernel";
import type { CanvasAcceptedInputPresentation } from "../input/accepted-input-presentation.js";
import type { CanvasCaretDebugSnapshot } from "./caret-debug.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { presentationRectsOverlap } from "./presentation-geometry.js";

export function sortedDebugKeys(keys: ReadonlySet<string>): readonly string[] {
  return Object.freeze([...keys].sort());
}

export function canvasImeDebugSceneSnapshot(
  scene: CanvasSceneModel,
  blockKey: string,
): Readonly<Record<string, unknown>> {
  const flowId = scene.flowIdByBlockKey.get(blockKey);
  if (flowId === undefined) {
    return Object.freeze({ status: "unmapped", blockKey });
  }
  const flow = scene.flowsById.get(flowId);
  if (flow === undefined) {
    return Object.freeze({ status: "missing-flow", blockKey, flowId });
  }
  const layout = getCanvasFlowLayout(flow);
  const editableBlocks = editableBlocksInBlocks(layout.blocks);
  const blockIndex = editableBlocks.findIndex(
    (block) => block.key === blockKey,
  );
  if (blockIndex < 0) {
    return Object.freeze({ status: "missing-block", blockKey, flowId });
  }
  const trackedBlock = editableBlocks[blockIndex]!;
  const blockRect = Object.freeze({
    x: 0,
    y: trackedBlock.box.marginBox.y,
    width: layout.width,
    height: trackedBlock.box.marginBox.height,
  });
  const placements = (scene.placementsByFlowId.get(flowId) ?? [])
    .filter((placement) =>
      presentationRectsOverlap(placement.placement.sourceRect, blockRect),
    )
    .map((placement) =>
      Object.freeze({
        targetId: placement.address.targetId,
        placementId: placement.address.placementId,
        fragmentId: placement.address.fragmentId,
        sourceRect: canvasImeDebugRect(placement.placement.sourceRect),
        targetRect: canvasImeDebugRect(placement.placement.rect),
        clip:
          placement.placement.clip === undefined
            ? null
            : canvasImeDebugRect(placement.placement.clip),
        visibleRect: canvasImeDebugRect(placement.visibleRect),
        overflow: placement.placement.overflow ?? null,
      }),
    );
  const neighborStart = Math.max(0, blockIndex - 1);
  const neighborEnd = Math.min(editableBlocks.length, blockIndex + 2);
  return Object.freeze({
    status: "mapped",
    flowId,
    flowWidth: debugNumber(layout.width),
    flowHeight: debugNumber(layout.height),
    contentWidth: debugNumber(layout.contentWidth),
    lineHeight: debugNumber(layout.lineHeight),
    blockGap: debugNumber(layout.blockGap),
    blockCount: editableBlocks.length,
    trackedBlockIndex: blockIndex,
    blocks: Object.freeze(
      editableBlocks.slice(neighborStart, neighborEnd).map((block, index) =>
        Object.freeze({
          relation:
            neighborStart + index < blockIndex
              ? "previous"
              : neighborStart + index === blockIndex
                ? "tracked"
                : "next",
          index: neighborStart + index,
          key: block.key,
          type: block.type,
          rect: canvasImeDebugRect(block.box.marginBox),
          contentBox: canvasImeDebugRect(block.box.contentBox),
          lineCount: block.lines.length,
          paragraph:
            block.paragraph === undefined
              ? null
              : Object.freeze({
                  nativeHeight: debugNumber(block.paragraph.height),
                  flowHeight: debugNumber(block.paragraph.flowHeight),
                  nativeLineCount: block.paragraph.lines.length,
                  flowLineCount: block.paragraph.flowLines.length,
                  fontRevision: block.paragraph.fontRevision,
                }),
          grid:
            block.grid === undefined
              ? null
              : Object.freeze({
                  width: debugNumber(block.grid.width),
                  height: debugNumber(block.grid.height),
                  rowCount: block.grid.rowOffsets.length - 1,
                  cellCount: block.grid.cells.length,
                }),
        }),
      ),
    ),
    placements: Object.freeze(placements),
  });
}

export function canvasImeDebugHostSnapshot(
  host: HTMLDivElement,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    offsetWidth: host.offsetWidth,
    offsetHeight: host.offsetHeight,
    clientWidth: host.clientWidth,
    clientHeight: host.clientHeight,
    scrollWidth: host.scrollWidth,
    scrollHeight: host.scrollHeight,
    scrollLeft: debugNumber(host.scrollLeft),
    scrollTop: debugNumber(host.scrollTop),
    overflowX: host.style.overflowX,
    overflowY: host.style.overflowY,
    bounds: canvasImeDebugDomRect(host.getBoundingClientRect()),
  });
}

export function canvasImeDebugNativeInputNodes(
  nodes: readonly Node[],
): readonly Readonly<Record<string, unknown>>[] {
  return Object.freeze(
    nodes.map((node) => {
      if (node.nodeType !== 1) {
        return Object.freeze({ nodeType: node.nodeType });
      }
      const element = node as HTMLElement;
      return Object.freeze({
        tagName: element.tagName.toLowerCase(),
        bounds: canvasImeDebugDomRect(element.getBoundingClientRect()),
        style: Object.freeze({
          left: element.style.left,
          top: element.style.top,
          width: element.style.width,
          height: element.style.height,
          lineHeight: element.style.lineHeight,
        }),
        geometryAuthority: element.dataset.soeditorTextInputGeometry ?? null,
      });
    }),
  );
}

function canvasImeDebugRect(rect: LayoutRect): Readonly<LayoutRect> {
  return Object.freeze({
    x: debugNumber(rect.x),
    y: debugNumber(rect.y),
    width: debugNumber(rect.width),
    height: debugNumber(rect.height),
  });
}

function canvasImeDebugDomRect(rect: DOMRect): Readonly<LayoutRect> {
  return canvasImeDebugRect({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
}

function debugNumber(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function canvasImeDebugMaterializedInput(
  materialized: CanvasAcceptedInputPresentation,
  context: {
    readonly focused: boolean;
    readonly blinkVisible: boolean;
    readonly caretOverlay: HTMLElement;
    readonly textInputTarget: HTMLElement;
  },
): Readonly<Record<string, unknown>> {
  const { caretOverlay, textInputTarget } = context;
  return {
    authority: materialized.authority,
    source: materialized.source,
    blockKey: materialized.blockKey,
    offset: materialized.offset,
    affinity: materialized.affinity,
    flowId: materialized.flowId,
    placementAddress: materialized.placementAddress,
    sceneCaretRect: materialized.sceneCaretRect,
    hostCssRect: materialized.hostCssRect,
    clientCssRect: materialized.clientCssRect,
    controlClientRect: materialized.controlClientRect,
    selectionClientRect: materialized.selectionClientRect,
    focused: context.focused,
    blinkVisible: context.blinkVisible,
    policyAllowsVisibleCaret: materialized.visibleCaret,
    domCaretVisible: caretOverlay.style.display !== "none",
    textareaGeometryAuthority:
      textInputTarget.dataset.soeditorTextInputGeometry ?? null,
    textareaStyle: Object.freeze({
      left: textInputTarget.style.left,
      top: textInputTarget.style.top,
      width: textInputTarget.style.width,
      height: textInputTarget.style.height,
      lineHeight: textInputTarget.style.lineHeight,
    }),
    caretStyle: Object.freeze({
      left: caretOverlay.style.left,
      top: caretOverlay.style.top,
      width: caretOverlay.style.width,
      height: caretOverlay.style.height,
      display: caretOverlay.style.display,
    }),
  };
}

export function canvasCaretDebugSnapshot(
  materialized: CanvasAcceptedInputPresentation,
  focused: boolean,
): CanvasCaretDebugSnapshot {
  return Object.freeze({
    focused,
    source: materialized.source,
    visualPoint: Object.freeze({
      blockKey: materialized.blockKey,
      offset: materialized.offset,
      affinity: materialized.affinity,
    }),
    lexicalPoint: materialized.lexicalPoint ?? null,
    inlineCaret: materialized.inlineCaret ?? null,
    visual: Object.freeze({
      flowId: materialized.flowId,
      targetId: materialized.placementAddress.targetId,
      placementId: materialized.placementAddress.placementId,
    }),
    sceneRect: materialized.sceneCaretRect,
    hostCssRect: materialized.hostCssRect,
    clientCssRect: materialized.clientCssRect,
    controlClientRect: materialized.controlClientRect,
  });
}

export function canvasImeDebugAcceptedPresentation(
  candidate: CanvasPresentationFrame,
  context: {
    readonly updateRevision: number;
    readonly geometryRevision: number;
    readonly trackedBlockKey: string;
    readonly formalChangedBlockKeys: ReadonlySet<string>;
    readonly formalIntrinsicChangedBlockKeys: ReadonlySet<string>;
    readonly presentedChangedBlockKeys: ReadonlySet<string>;
    readonly presentedIntrinsicChangedBlockKeys: ReadonlySet<string>;
    readonly host: HTMLDivElement;
    readonly nativeInputNodes: readonly Node[];
  },
): Readonly<Record<string, unknown>> {
  const trackedBlockKey = context.trackedBlockKey;
  return {
    updateRevision: context.updateRevision,
    geometryRevision: context.geometryRevision,
    composerId: candidate.composerId,
    draft:
      candidate.draft === null
        ? null
        : Object.freeze({
            blockKey: candidate.draft.blockKey,
            startOffset: candidate.draft.startOffset,
            endOffset: candidate.draft.endOffset,
            preeditLength: candidate.draft.preedit.length,
          }),
    trackedBlockKey,
    formalChangedBlockKeys: sortedDebugKeys(context.formalChangedBlockKeys),
    formalIntrinsicChangedBlockKeys: sortedDebugKeys(
      context.formalIntrinsicChangedBlockKeys,
    ),
    presentedChangedBlockKeys: sortedDebugKeys(
      context.presentedChangedBlockKeys,
    ),
    presentedIntrinsicChangedBlockKeys: sortedDebugKeys(
      context.presentedIntrinsicChangedBlockKeys,
    ),
    formal: canvasImeDebugSceneSnapshot(candidate.formal, trackedBlockKey),
    presented: canvasImeDebugSceneSnapshot(
      candidate.presented,
      trackedBlockKey,
    ),
    plan: Object.freeze({
      width: candidate.presented.plan.width,
      height: candidate.presented.plan.height,
      targetCount: candidate.presented.plan.targets.length,
    }),
    host: canvasImeDebugHostSnapshot(context.host),
    nativeInputNodes: canvasImeDebugNativeInputNodes(context.nativeInputNodes),
  };
}
