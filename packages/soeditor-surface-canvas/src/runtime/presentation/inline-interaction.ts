import {
  $getSelection,
  $isNodeSelection,
  COMMAND_PRIORITY_HIGH,
  type EditorState,
  type LexicalEditor,
} from "lexical";
import {
  caretOccurrenceForOffset,
  editableBlocksInBlocks,
  emptyParagraphFormattingContextRect,
  visualPlacementsForSceneCaretOccurrence,
  visualPlacementsForSceneSourcePoint,
} from "@soeditor/render-kernel";
import type {
  BlockLayout,
  BlockNodeSelectionRun,
  ParagraphIntrinsicLayout,
  LayoutRect,
} from "@soeditor/render-kernel";
import {
  RESOLVE_CANVAS_NODE_RECT_COMMAND,
  RESOLVE_CANVAS_TARGET_RECT_COMMAND,
  RESOLVE_CANVAS_SELECTION_TARGET_COMMAND,
  RESOLVE_CANVAS_SELECTION_RECTS_COMMAND,
  RESOLVE_CANVAS_SOURCE_RECTS_COMMAND,
  SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND,
  type CanvasInlineFocus,
  type CanvasScrollAlignment,
} from "../../extension/inline-interaction.js";
import type { CanvasSurfaceRegistry } from "../../extension/canvas-surface-extension.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { presentationRectsOverlap } from "./presentation-geometry.js";
import { runSurfaceCleanupCallbacks } from "./canvas-surface-failure.js";
import { ownerOutlinePaths, type PresentedOwnerRect } from "./owner-outline.js";
import { resolveCanvasSelectionViewportRects } from "./selection-geometry.js";
import {
  resolveCanvasCurrentSelectionSceneRects,
  resolveCanvasLogicalRangeSceneRects,
  resolveCanvasSourceNodeSceneRects,
  resolveCanvasSourceViewportRects,
} from "./source-geometry.js";
const FOCUS_STROKE_WIDTH = 2;
const FOCUS_OUTLINE_OFFSET = 2;

/** Use the one native line box for every style fragment of an owner line. */
function ownerLineRects(
  block: BlockLayout,
  owner: BlockNodeSelectionRun,
): LayoutRect[] {
  const paragraph = block.paragraph;
  const origin = block.paragraphOrigin;
  if (paragraph === undefined || origin === undefined) return [];
  const result: LayoutRect[] = [];
  for (const line of block.lines) {
    const start = Math.max(owner.start, line.startOffset);
    const end = Math.min(owner.end, line.displayEnd);
    if (end <= start) continue;
    const fragments = paragraph.selectionRects({ start, end }).rects;
    if (fragments.length === 0) continue;
    const left = Math.min(...fragments.map((rect) => rect.x));
    const right = Math.max(...fragments.map((rect) => rect.x + rect.width));
    result.push({
      x: origin.x + left,
      y: line.nativeRect.y,
      width: right - left,
      height: line.nativeRect.height,
    });
  }
  return result;
}

/** Public layout contexts already carry the complete inline-block box. */
function formattingOwnerRect(
  paragraph: ParagraphIntrinsicLayout,
  nodeKey: string,
  origin: { x: number; y: number },
): LayoutRect | null {
  for (const context of paragraph.inlineContexts ?? []) {
    if (context.key === nodeKey)
      return {
        ...context.rect,
        x: origin.x + context.rect.x,
        y: origin.y + context.rect.y,
      };
    const nested = formattingOwnerRect(context.paragraph, nodeKey, {
      x: origin.x + context.paragraphOrigin.x,
      y: origin.y + context.paragraphOrigin.y,
    });
    if (nested !== null) return nested;
  }
  return null;
}

/** Accepted geometry for product-neutral content activation and transient part focus. */
export function createCanvasInlineInteraction(input: {
  editor: LexicalEditor;
  registry: CanvasSurfaceRegistry;
  host: HTMLElement;
  overlayRoot: HTMLElement;
  getAccepted(): CanvasPresentationFrame | null;
  acquireAccepted?(): CanvasPresentationFrame | null;
  getViewport(): LayoutRect;
  getResizeOverlayTarget?(): string | null;
  schedule(): void;
}) {
  const sources = [
    ...new Set(
      input.registry
        .getNodeAdapters()
        .flatMap((adapter) =>
          adapter.focusSource === undefined ? [] : [adapter.focusSource],
        ),
    ),
  ];
  const rings: HTMLDivElement[] = [];
  const partHighlights: HTMLDivElement[] = [];
  let ownerOutline: SVGSVGElement | null = null;
  const emptySelections = new Map<string, HTMLDivElement>();
  let paintedFocus = "null";
  const focus = () =>
    sources
      .map((source) => source.getSnapshot())
      .find((snapshot) => snapshot !== null) ?? null;
  const sourceRects = (
    presentation: CanvasPresentationFrame,
    target: Pick<CanvasInlineFocus, "nodeKey" | "scope" | "partId" | "kind">,
    onlyEmpty = false,
    point?: { x: number; y: number },
    includeOffscreen = false,
  ): PresentedOwnerRect[] => {
    const result: PresentedOwnerRect[] = [];
    if (!onlyEmpty) {
      for (const sceneTarget of presentation.presented.targets) {
        for (const placement of sceneTarget.placements) {
          const boxes: LayoutRect[] = [];
          const visit = (block: BlockLayout): void => {
            if (block.structuralContainer && block.key === target.nodeKey) {
              boxes.push(
                target.scope === "owner"
                  ? block.box.borderBox
                  : block.box.contentBox,
              );
              return;
            }
            if (
              block.containerPath?.some((owner) => owner.key === target.nodeKey)
            )
              boxes.push(block.box.marginBox);
            else
              for (const cell of block.grid?.cells ?? [])
                cell.blocks.forEach(visit);
          };
          placement.layout.blocks.forEach(visit);
          if (boxes.length === 0) continue;
          const left = Math.min(...boxes.map((rect) => rect.x));
          const top = Math.min(...boxes.map((rect) => rect.y));
          const right = Math.max(...boxes.map((rect) => rect.x + rect.width));
          const bottom = Math.max(...boxes.map((rect) => rect.y + rect.height));
          const mapped = placement.transform.sourceRectToTargetBounds({
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
          });
          const visible = placement.visibleRect;
          const x = Math.max(mapped.x, visible.x);
          const y = Math.max(mapped.y, visible.y);
          const width =
            Math.min(mapped.x + mapped.width, visible.x + visible.width) - x;
          const height =
            Math.min(mapped.y + mapped.height, visible.y + visible.height) - y;
          if (width <= 0 || height <= 0) continue;
          const rect = {
            x: x + sceneTarget.target.rect.x,
            y: y + sceneTarget.target.rect.y,
            width,
            height,
            targetId: placement.address.targetId,
            placementId: placement.address.placementId,
          };
          if (
            !includeOffscreen &&
            !presentationRectsOverlap(rect, input.getViewport())
          )
            continue;
          if (
            point !== undefined &&
            !(
              point.x >= rect.x &&
              point.x <= rect.x + rect.width &&
              point.y >= rect.y &&
              point.y <= rect.y + rect.height
            )
          )
            continue;
          result.push(rect);
        }
      }
      if (result.length > 0) {
        const preferred = result.findIndex(
          (rect) =>
            rect.targetId === presentation.selectionAddress?.targetId &&
            rect.placementId === presentation.selectionAddress?.placementId,
        );
        if (preferred > 0) result.unshift(...result.splice(preferred, 1));
        return result;
      }
    }
    for (const story of presentation.presented.stories) {
      for (const block of editableBlocksInBlocks(story.layout.blocks)) {
        const atom = block.atomRuns?.find((run) => run.key === target.nodeKey);
        const owner = block.nodeSelectionRuns?.find(
          (run) => run.key === target.nodeKey,
        );
        const ownerBox =
          target.scope !== "owner"
            ? null
            : block.key === target.nodeKey
              ? block.box.borderBox
              : block.paragraph !== undefined &&
                  block.paragraphOrigin !== undefined
                ? formattingOwnerRect(
                    block.paragraph,
                    target.nodeKey,
                    block.paragraphOrigin,
                  )
                : null;
        if (atom === undefined && owner === undefined && ownerBox === null)
          continue;
        if (onlyEmpty && (owner === undefined || owner.start !== owner.end))
          continue;
        const rects: LayoutRect[] = [];
        let hasInteractiveDecorationRects = false;
        const wholeOwner = target.scope === "owner" && owner !== undefined;
        const contentAtom = atom !== undefined && !wholeOwner;
        const offset = wholeOwner
          ? owner.start
          : (atom?.start ?? owner?.contentStart ?? owner?.start ?? 0);
        if (ownerBox !== null) {
          rects.push(ownerBox);
        } else if (contentAtom) {
          if (target.partId === undefined) {
            // Product interaction marks semantic content even when its visual
            // is shaped as a wrapping decoration beside an empty atomic value.
            // Non-interactive labels/tags remain outside the content anchor.
            if (
              block.paragraph !== undefined &&
              block.paragraphOrigin !== undefined
            ) {
              for (const run of block.inlineDecorationCaretRuns ?? []) {
                if (
                  run.ownerKey !== target.nodeKey ||
                  run.interaction === undefined
                )
                  continue;
                for (const local of block.paragraph.selectionRects({
                  start: run.start,
                  end: run.end,
                }).rects) {
                  rects.push({
                    ...local,
                    x: local.x + block.paragraphOrigin.x,
                    y: local.y + block.paragraphOrigin.y,
                  });
                }
              }
            }
            hasInteractiveDecorationRects = rects.length > 0;
            if (atom.rect.width > 0 || rects.length === 0) {
              rects.push(atom.rect);
            }
          } else {
            const part = atom.visualLayout.parts.find(
              (part) =>
                part.source.focusId === target.partId &&
                (target.kind === undefined || part.kind === target.kind),
            );
            if (part !== undefined)
              rects.push({
                ...part.rect,
                x: atom.visualOrigin.x + part.rect.x,
                y: atom.visualOrigin.y + part.rect.y,
              });
          }
        } else if (
          block.paragraph !== undefined &&
          block.paragraphOrigin !== undefined
        ) {
          if (wholeOwner) rects.push(...ownerLineRects(block, owner));
          if (rects.length === 0) {
            // Empty source content may still paint an anchored placeholder. Its
            // native visual span belongs to this owner even though source length
            // is zero; use that span for both focus and external UI anchoring.
            let contentEnd = wholeOwner
              ? owner.end
              : (owner!.contentEnd ?? owner!.end);
            if (!wholeOwner && contentEnd === offset) {
              for (const range of block.sourceRanges ?? []) {
                if (
                  range.mapping === "anchor" &&
                  range.start === offset &&
                  range.end <= owner!.end
                ) {
                  contentEnd = Math.max(contentEnd, range.end);
                }
              }
            }
            // Keep every native selection fragment (including bidi and wrapped
            // lines), rather than boxing the union or only painting the first.
            for (const local of block.paragraph.selectionRects({
              start: offset,
              end: contentEnd,
            }).rects)
              rects.push({
                ...local,
                x: local.x + block.paragraphOrigin.x,
                y: local.y + block.paragraphOrigin.y,
              });
            if (rects.length === 0) {
              const empty = emptyParagraphFormattingContextRect(
                block.paragraph,
                target.nodeKey,
                block.paragraphOrigin.x,
                block.paragraphOrigin.y,
              );
              if (empty !== null) rects.push(empty);
            }
          }
        }
        const flowId = presentation.presented.flowIdByBlockKey.get(block.key);
        if (flowId === undefined) continue;
        const occurrence = caretOccurrenceForOffset(
          block,
          offset,
          "downstream",
          block.inlineFormattingRuns?.some((run) => run.key === target.nodeKey)
            ? { key: target.nodeKey }
            : undefined,
        );
        for (const rect of rects) {
          const visuals =
            !hasInteractiveDecorationRects &&
            (contentAtom || rects.length === 1)
              ? occurrence === null
                ? []
                : visualPlacementsForSceneCaretOccurrence(
                    presentation.presented,
                    flowId,
                    occurrence,
                  )
              : visualPlacementsForSceneSourcePoint(
                  presentation.presented,
                  flowId,
                  { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
                );
          const candidates = visuals
            .map((visual) => {
              const mapped = visual.sourceRectToTargetBounds(rect);
              return {
                address: visual.address,
                rect: {
                  ...mapped,
                  x: mapped.x + visual.target.target.rect.x,
                  y: mapped.y + visual.target.target.rect.y,
                },
              };
            })
            .filter(
              (item) =>
                includeOffscreen ||
                presentationRectsOverlap(item.rect, input.getViewport()),
            );
          const chosen =
            point === undefined
              ? (candidates.find(
                  (item) =>
                    item.address.targetId ===
                      presentation.selectionAddress?.targetId &&
                    item.address.placementId ===
                      presentation.selectionAddress?.placementId,
                ) ?? candidates[0])
              : candidates.find(
                  ({ rect }) =>
                    point.x >= rect.x &&
                    point.x <= rect.x + rect.width &&
                    point.y >= rect.y &&
                    point.y <= rect.y + rect.height,
                );
          if (chosen !== undefined)
            result.push({
              ...chosen.rect,
              targetId: chosen.address.targetId,
              placementId: chosen.address.placementId,
            });
        }
      }
    }
    return result;
  };
  const cleanups: Array<() => void> = [];
  try {
    for (const source of sources)
      cleanups.push(source.subscribe(input.schedule));
    cleanups.push(
      input.editor.registerCommand(
        RESOLVE_CANVAS_SOURCE_RECTS_COMMAND,
        ({ nodeKey, resolve }) => {
          if (typeof nodeKey !== "string" || typeof resolve !== "function")
            return false;
          const presentation = input.getAccepted();
          if (presentation === null) return false;
          resolve(
            resolveCanvasSourceViewportRects(
              presentation,
              input.host,
              input.getViewport(),
              nodeKey,
            ),
          );
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      input.editor.registerCommand(
        RESOLVE_CANVAS_SELECTION_RECTS_COMMAND,
        ({ resolve }) => {
          const presentation = input.getAccepted();
          if (presentation === null || typeof resolve !== "function")
            return false;
          resolve(
            resolveCanvasSelectionViewportRects(
              presentation,
              input.host,
              input.getViewport(),
            ),
          );
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      input.editor.registerCommand(
        RESOLVE_CANVAS_TARGET_RECT_COMMAND,
        ({ targetId, resolve }) => {
          if (typeof targetId !== "string" || typeof resolve !== "function")
            return false;
          const presentation = input.getAccepted();
          if (presentation === null) return false;
          const sceneTarget = presentation.formal.targetsById.get(targetId);
          if (sceneTarget === undefined) return false;
          const targetRect = sceneTarget.target.rect;
          const host = input.host.getBoundingClientRect();
          const zoom = presentation.geometry.zoom;
          resolve(
            Object.freeze({
              x:
                host.x +
                input.host.clientLeft +
                targetRect.x * zoom -
                input.host.scrollLeft,
              y:
                host.y +
                input.host.clientTop +
                targetRect.y * zoom -
                input.host.scrollTop,
              width: targetRect.width * zoom,
              height: targetRect.height * zoom,
              zoom,
            }),
          );
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      input.editor.registerCommand(
        RESOLVE_CANVAS_SELECTION_TARGET_COMMAND,
        ({ resolve }) => {
          const presentation = input.getAccepted();
          const address = presentation?.selectionAddress;
          if (
            presentation == null ||
            address == null ||
            typeof resolve !== "function"
          )
            return false;
          const target = presentation.formal.targetsById.get(address.targetId);
          if (
            target?.placements.some(
              (placement) =>
                placement.address.placementId === address.placementId,
            ) !== true
          )
            return false;
          resolve(
            Object.freeze({
              targetId: address.targetId,
              placementId: address.placementId,
            }),
          );
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      input.editor.registerCommand(
        RESOLVE_CANVAS_NODE_RECT_COMMAND,
        ({ nodeKey, scope, point, resolve }) => {
          if (
            typeof nodeKey !== "string" ||
            typeof resolve !== "function" ||
            (scope !== undefined && scope !== "content" && scope !== "owner")
          )
            return false;
          const presentation = input.getAccepted();
          if (presentation === null) return false;
          if (
            point !== undefined &&
            (point === null ||
              !Number.isFinite(point.x) ||
              !Number.isFinite(point.y))
          )
            return false;
          const host = input.host.getBoundingClientRect();
          const zoom = presentation.geometry.zoom;
          const scenePoint =
            point === undefined
              ? undefined
              : {
                  x:
                    (point.x -
                      host.x -
                      input.host.clientLeft +
                      input.host.scrollLeft) /
                    zoom,
                  y:
                    (point.y -
                      host.y -
                      input.host.clientTop +
                      input.host.scrollTop) /
                    zoom,
                };
          const rect = sourceRects(
            presentation,
            { nodeKey, ...(scope === undefined ? {} : { scope }) },
            false,
            scenePoint,
          )[0];
          if (rect === undefined) return false;
          resolve({
            x:
              host.x +
              input.host.clientLeft +
              rect.x * zoom -
              input.host.scrollLeft,
            y:
              host.y +
              input.host.clientTop +
              rect.y * zoom -
              input.host.scrollTop,
            width: rect.width * zoom,
            height: rect.height * zoom,
          });
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      input.editor.registerCommand(
        SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND,
        (payload) => {
          if (payload === null || typeof payload !== "object") return false;
          const blockAlign = payload.block ?? "nearest";
          const inlineAlign = payload.inline ?? "nearest";
          if (
            !isValidScrollAlignment(blockAlign) ||
            !isValidScrollAlignment(inlineAlign) ||
            (payload.scope !== undefined &&
              payload.scope !== "content" &&
              payload.scope !== "owner") ||
            (payload.nodeKey !== undefined &&
              (typeof payload.nodeKey !== "string" ||
                payload.nodeKey.length === 0))
          ) {
            return false;
          }
          if (
            payload.range !== undefined &&
            !isValidScrollRange(payload.range)
          ) {
            return false;
          }
          const presentation = (input.acquireAccepted ?? input.getAccepted)();
          if (presentation === null) return false;

          const targetSceneRect = resolveScrollTargetSceneRect(
            presentation,
            payload,
            sourceRects,
          );
          if (targetSceneRect === null) return false;

          const zoom = presentation.geometry.zoom;
          const viewport = input.getViewport();
          const viewportCssWidth = viewport.width * zoom;
          const viewportCssHeight = viewport.height * zoom;
          const maxScrollLeft = Math.max(
            0,
            presentation.presented.plan.width * zoom - viewportCssWidth,
          );
          const maxScrollTop = Math.max(
            0,
            presentation.presented.plan.height * zoom - viewportCssHeight,
          );
          const nextScrollLeft = alignScrollAxis(
            input.host.scrollLeft,
            viewportCssWidth,
            targetSceneRect.x * zoom,
            targetSceneRect.width * zoom,
            maxScrollLeft,
            inlineAlign,
          );
          const nextScrollTop = alignScrollAxis(
            input.host.scrollTop,
            viewportCssHeight,
            targetSceneRect.y * zoom,
            targetSceneRect.height * zoom,
            maxScrollTop,
            blockAlign,
          );
          const changed =
            input.host.scrollLeft !== nextScrollLeft ||
            input.host.scrollTop !== nextScrollTop;
          input.host.scrollLeft = nextScrollLeft;
          input.host.scrollTop = nextScrollTop;
          if (changed) {
            input.schedule();
          }
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
  } catch (error) {
    const errors = runSurfaceCleanupCallbacks(cleanups.reverse());
    if (errors.length)
      throw new AggregateError(
        [error, ...errors],
        "Canvas inline interaction setup failed",
      );
    throw error;
  }
  let disposed = false;
  return {
    getOwnerFocusKey(): string | null {
      const current = focus();
      return current?.scope === "owner" ? current.nodeKey : null;
    },
    suppressSelection(editorState: EditorState): boolean {
      const current = focus();
      return (
        current !== null &&
        editorState.read(() => {
          const selection = $getSelection();
          return (
            $isNodeSelection(selection) &&
            selection.getNodes().length === 1 &&
            selection.getNodes()[0]!.getKey() === current.nodeKey
          );
        })
      );
    },
    takePaintChange(): boolean {
      const next = JSON.stringify(focus());
      const changed = next !== paintedFocus;
      paintedFocus = next;
      return changed;
    },
    render(presentation: CanvasPresentationFrame | null) {
      const current = focus();
      const selected =
        presentation?.editorState.read(() => {
          const selection = $getSelection();
          return $isNodeSelection(selection)
            ? selection.getNodes().map((node) => node.getKey())
            : [];
        }) ?? [];
      const retained = new Set<string>();
      for (const key of selected) {
        if (presentation === null || key === current?.nodeKey) continue;
        const box = sourceRects(presentation, { nodeKey: key }, true)[0];
        if (box === undefined) continue;
        retained.add(key);
        let element = emptySelections.get(key);
        if (element === undefined) {
          element = input.host.ownerDocument.createElement("div");
          element.setAttribute("data-soeditor-inline-owner-box-selection", "");
          element.style.cssText =
            "position:absolute;pointer-events:none;background:rgba(37,99,235,.28);z-index:3";
          input.overlayRoot.append(element);
          emptySelections.set(key, element);
        }
        const zoom = presentation.geometry.zoom;
        element.style.left = `${box.x * zoom}px`;
        element.style.top = `${box.y * zoom}px`;
        element.style.width = `${box.width * zoom}px`;
        element.style.height = `${box.height * zoom}px`;
      }
      for (const [key, element] of emptySelections)
        if (!retained.has(key)) {
          element.remove();
          emptySelections.delete(key);
        }
      const rects =
        presentation === null ||
        current === null ||
        input.getResizeOverlayTarget?.() === current.nodeKey
          ? []
          : sourceRects(
              presentation,
              current.scope === "owner"
                ? { nodeKey: current.nodeKey, scope: "owner" }
                : current,
            );
      const partRects =
        presentation !== null &&
        current?.scope === "owner" &&
        current.partId !== undefined
          ? sourceRects(presentation, { ...current, scope: "content" })
          : [];
      while (partHighlights.length > partRects.length)
        partHighlights.pop()!.remove();
      const connectedOwner = current?.scope === "owner" && rects.length > 1;
      while (rings.length > (connectedOwner ? 0 : rects.length))
        rings.pop()!.remove();
      if (current === null || presentation === null) {
        ownerOutline?.remove();
        ownerOutline = null;
        return;
      }
      const outline = current.outline ?? {
        width: FOCUS_STROKE_WIDTH,
        offset: FOCUS_OUTLINE_OFFSET,
        radius: 0,
      };
      const zoom = presentation.geometry.zoom;
      partRects.forEach((rect, index) => {
        let highlight = partHighlights[index];
        if (highlight === undefined) {
          highlight = input.host.ownerDocument.createElement("div");
          highlight.setAttribute("data-soeditor-inline-part-focus", "");
          highlight.style.cssText =
            "position:absolute;pointer-events:none;opacity:0.16;z-index:3";
          input.overlayRoot.append(highlight);
          partHighlights.push(highlight);
        }
        highlight.dataset.partId = current.partId!;
        highlight.style.left = `${rect.x * zoom}px`;
        highlight.style.top = `${rect.y * zoom}px`;
        highlight.style.width = `${rect.width * zoom}px`;
        highlight.style.height = `${rect.height * zoom}px`;
        highlight.style.borderRadius = `${2 * zoom}px`;
        highlight.style.backgroundColor = current.color;
      });
      const outset = (outline.width + outline.offset) * zoom;
      if (connectedOwner) {
        if (ownerOutline === null) {
          ownerOutline = input.host.ownerDocument.createElementNS(
            "http://www.w3.org/2000/svg",
            "svg",
          );
          ownerOutline.setAttribute("data-soeditor-inline-control-focus", "");
          ownerOutline.dataset.scope = "owner";
          ownerOutline.style.cssText =
            "position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:4";
          input.overlayRoot.append(ownerOutline);
        }
        ownerOutline.dataset.partId = current.partId ?? "content";
        ownerOutline.replaceChildren(
          ...ownerOutlinePaths(
            rects,
            zoom,
            (outline.offset + outline.width / 2) * zoom,
          ).map((d) => {
            const path = input.host.ownerDocument.createElementNS(
              "http://www.w3.org/2000/svg",
              "path",
            );
            path.setAttribute("d", d);
            path.setAttribute("fill", "none");
            path.setAttribute("stroke", current.color);
            path.setAttribute("stroke-width", String(outline.width * zoom));
            path.setAttribute("stroke-linecap", "round");
            path.setAttribute("stroke-linejoin", "round");
            return path;
          }),
        );
        return;
      }
      ownerOutline?.remove();
      ownerOutline = null;
      rects.forEach((rect, index) => {
        let ring = rings[index];
        if (ring === undefined) {
          ring = input.host.ownerDocument.createElement("div");
          ring.setAttribute("data-soeditor-inline-control-focus", "");
          ring.style.cssText =
            "position:absolute;pointer-events:none;box-sizing:border-box;border-style:solid;z-index:4";
          input.overlayRoot.append(ring);
          rings.push(ring);
        }
        ring.dataset.partId = current.partId ?? "content";
        ring.dataset.scope = current.scope ?? "content";
        ring.style.left = `${rect.x * zoom - outset}px`;
        ring.style.top = `${rect.y * zoom - outset}px`;
        ring.style.width = `${rect.width * zoom + outset * 2}px`;
        ring.style.height = `${rect.height * zoom + outset * 2}px`;
        ring.style.borderWidth = `${outline.width * zoom}px`;
        // Match the outer corner of a DOM outline around the content box.
        ring.style.borderRadius = `${outline.radius === 0 ? 0 : outline.radius * zoom + outset}px`;
        ring.style.borderColor = current.color;
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const element of emptySelections.values()) element.remove();
      emptySelections.clear();
      for (const ring of rings) ring.remove();
      rings.length = 0;
      for (const highlight of partHighlights) highlight.remove();
      partHighlights.length = 0;
      ownerOutline?.remove();
      ownerOutline = null;
      const errors = runSurfaceCleanupCallbacks(cleanups.reverse());
      if (errors.length)
        throw new AggregateError(
          errors,
          "Canvas inline interaction cleanup failed",
        );
    },
  };
}

function isValidScrollAlignment(
  value: unknown,
): value is CanvasScrollAlignment {
  return (
    value === "start" ||
    value === "center" ||
    value === "end" ||
    value === "nearest"
  );
}

function isValidScrollRange(
  range: unknown,
): range is NonNullable<
  import("../../extension/inline-interaction.js").ScrollCanvasSourceIntoViewPayload["range"]
> {
  if (range === null || typeof range !== "object") return false;
  const candidate = range as { anchor?: unknown; focus?: unknown };
  return (
    isValidScrollPoint(candidate.anchor) && isValidScrollPoint(candidate.focus)
  );
}

function isValidScrollPoint(point: unknown): boolean {
  if (point === null || typeof point !== "object") return false;
  const p = point as { key?: unknown; offset?: unknown; type?: unknown };
  return (
    typeof p.key === "string" &&
    p.key.length > 0 &&
    typeof p.offset === "number" &&
    Number.isSafeInteger(p.offset) &&
    p.offset >= 0 &&
    (p.type === "text" || p.type === "element")
  );
}

function resolveScrollTargetSceneRect(
  presentation: CanvasPresentationFrame,
  payload: import("../../extension/inline-interaction.js").ScrollCanvasSourceIntoViewPayload,
  sourceRects: (
    presentation: CanvasPresentationFrame,
    target: Pick<CanvasInlineFocus, "nodeKey" | "scope" | "partId" | "kind">,
    onlyEmpty?: boolean,
    point?: { x: number; y: number },
    includeOffscreen?: boolean,
  ) => PresentedOwnerRect[],
): LayoutRect | null {
  if (payload.range !== undefined) {
    return unionPreferredPlacementRects(
      resolveCanvasLogicalRangeSceneRects(
        presentation,
        payload.range.anchor,
        payload.range.focus,
      ),
      presentation.selectionAddress,
    );
  }
  if (payload.nodeKey !== undefined) {
    const direct = sourceRects(
      presentation,
      {
        nodeKey: payload.nodeKey,
        ...(payload.scope === undefined ? {} : { scope: payload.scope }),
      },
      false,
      undefined,
      true,
    );
    if (direct.length > 0) {
      return unionPreferredPlacementRects(
        direct,
        presentation.selectionAddress,
      );
    }
    return unionPreferredPlacementRects(
      resolveCanvasSourceNodeSceneRects(presentation, payload.nodeKey),
      presentation.selectionAddress,
    );
  }
  return unionPreferredPlacementRects(
    resolveCanvasCurrentSelectionSceneRects(presentation),
    presentation.selectionAddress,
  );
}

function unionPreferredPlacementRects(
  rects: readonly (LayoutRect & {
    readonly targetId: string;
    readonly placementId: string;
  })[],
  preferredAddress: {
    readonly targetId: string;
    readonly placementId: string;
  } | null,
): LayoutRect | null {
  if (rects.length === 0) return null;
  const preferred =
    preferredAddress === null
      ? undefined
      : rects.find(
          (item) =>
            item.targetId === preferredAddress.targetId &&
            item.placementId === preferredAddress.placementId,
        );
  const chosenTarget = preferred?.targetId ?? rects[0]!.targetId;
  const chosenPlacement = preferred?.placementId ?? rects[0]!.placementId;
  const group = rects.filter(
    (item) =>
      item.targetId === chosenTarget && item.placementId === chosenPlacement,
  );
  let minX = group[0]!.x;
  let minY = group[0]!.y;
  let maxX = group[0]!.x + group[0]!.width;
  let maxY = group[0]!.y + group[0]!.height;
  for (let index = 1; index < group.length; index += 1) {
    const item = group[index]!;
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y);
    maxX = Math.max(maxX, item.x + item.width);
    maxY = Math.max(maxY, item.y + item.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function alignScrollAxis(
  current: number,
  viewportSize: number,
  itemStart: number,
  itemSize: number,
  maxScroll: number,
  alignment: CanvasScrollAlignment,
): number {
  if (viewportSize <= 0) return Math.max(0, current);
  const itemEnd = itemStart + itemSize;
  let desired = current;
  if (alignment === "start") {
    desired = itemStart;
  } else if (alignment === "center") {
    desired = itemStart + (itemSize - viewportSize) / 2;
  } else if (alignment === "end") {
    desired = itemEnd - viewportSize;
  } else if (itemSize > viewportSize) {
    if (itemStart <= current && itemEnd >= current + viewportSize) {
      desired = current;
    } else if (
      Math.abs(itemStart - current) <=
      Math.abs(itemEnd - (current + viewportSize))
    ) {
      desired = itemStart;
    } else {
      desired = itemEnd - viewportSize;
    }
  } else if (itemStart < current) {
    desired = itemStart;
  } else if (itemEnd > current + viewportSize) {
    desired = itemEnd - viewportSize;
  }
  return Math.max(0, Math.min(maxScroll, desired));
}
