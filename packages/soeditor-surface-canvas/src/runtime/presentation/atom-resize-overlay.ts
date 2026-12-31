import { $getSelection, $isNodeSelection, type LexicalEditor } from "lexical";
import {
  atomResizeHandleRects,
  atomResizePreviewRect,
  caretOccurrenceForOffset,
  editableBlocksInBlocks,
  visualPlacementsForSceneCaretOccurrence,
  atomResizeCursor,
} from "@soeditor/render-kernel";
import type {
  BlockAtomLayout,
  BlockLayout,
  LayoutHit,
  CanvasAtomResizePayload,
  LayoutRect,
} from "@soeditor/render-kernel";
import type { CanvasSurfaceRegistry } from "../../extension/canvas-surface-extension.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import type { CanvasPointerSelectionTarget } from "../interaction/pointer-gesture.js";
import type { AcceptedCanvasFrame } from "../frame.js";
import { presentationRectsOverlap } from "./presentation-geometry.js";

export interface CanvasResizeHandleReceipt {
  readonly frame: AcceptedCanvasFrame;
  readonly selectionTarget?: CanvasPointerSelectionTarget;
  readonly hit: LayoutHit;
  readonly sourcePoint: { x: number; y: number };
  readonly sourceUnitsPerClient: { x: number; y: number };
}
interface ResizeView {
  readonly presentation: CanvasPresentationFrame;
  readonly frame: AcceptedCanvasFrame;
  readonly block: BlockLayout;
  readonly atom: BlockAtomLayout;
  readonly rect: LayoutRect;
  readonly sourceUnitsPerClient: { x: number; y: number };
  readonly address: { targetId: string; placementId: string };
  readonly mapRect: (rect: LayoutRect) => LayoutRect;
}
/** Surface-owned UI: content clipping and raster placement paint cannot cut interaction controls. */
export function createCanvasAtomResizeOverlay(input: {
  editor: LexicalEditor;
  registry: CanvasSurfaceRegistry;
  overlayRoot: HTMLElement;
  getAccepted(): CanvasPresentationFrame | null;
  getViewport(): LayoutRect;
  getPreview(): CanvasAtomResizePayload | null;
}) {
  const doc = input.overlayRoot.ownerDocument;
  const root = doc.createElement("div");
  root.dataset.soeditorAtomResizeOverlay = "";
  root.style.cssText =
    "position:absolute;inset:0;pointer-events:none;z-index:5;";
  const border = doc.createElement("div");
  border.dataset.soeditorAtomResizeOutline = "";
  border.style.cssText =
    "position:absolute;box-sizing:border-box;border:2px solid;pointer-events:none;";
  const previewImage = doc.createElement("img");
  previewImage.draggable = false;
  previewImage.setAttribute("aria-hidden", "true");
  previewImage.style.cssText =
    "position:absolute;pointer-events:none;box-sizing:border-box;";
  const hud = doc.createElement("div");
  hud.hidden = true;
  hud.dataset.soeditorAtomResizeHud = "";
  hud.setAttribute("aria-hidden", "true");
  hud.style.cssText =
    "position:absolute;transform:translateX(-100%);padding:2px 6px;border-radius:4px;background:rgba(15,23,42,0.86);color:#fff;font:600 11px/1.4 system-ui,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;box-shadow:0 2px 6px rgba(15,23,42,0.2);";
  root.append(previewImage, border, hud);
  const handles = new Map<string, HTMLButtonElement>();
  let view: ResizeView | null = null;
  let activeHandle: NonNullable<LayoutHit["atomResize"]>["handle"] | undefined;
  let disposed = false;
  const resolveView = (
    presentation: CanvasPresentationFrame,
  ): ResizeView | null => {
    const selectedKey = presentation.editorState.read(() => {
      const selection = $getSelection();
      if (!$isNodeSelection(selection)) return null;
      const nodes = selection.getNodes();
      return nodes.length === 1 ? nodes[0]!.getKey() : null;
    });
    if (selectedKey === null) return null;
    const focusKeys = input.registry
      .getNodeAdapters()
      .flatMap((adapter) => adapter.focusSource?.getSnapshot()?.nodeKey ?? []);
    const candidates: ResizeView[] = [];
    for (const story of presentation.presented.stories) {
      for (const block of editableBlocksInBlocks(story.layout.blocks)) {
        for (const atom of block.atomRuns ?? []) {
          if (
            atom.resize === undefined ||
            (atom.key !== selectedKey && !focusKeys.includes(atom.key))
          )
            continue;
          const flowId = presentation.presented.flowIdByBlockKey.get(block.key);
          const occurrence = caretOccurrenceForOffset(
            block,
            atom.start,
            "downstream",
          );
          if (flowId === undefined || occurrence === null) continue;
          for (const visual of visualPlacementsForSceneCaretOccurrence(
            presentation.presented,
            flowId,
            occurrence,
          )) {
            const accepted = input.getAccepted();
            if (accepted !== presentation) return null;
            const frame = presentation.framesByStoryId.get(
              visual.placement.flow.storyId,
            );
            if (frame === undefined) continue;
            const preview = input.getPreview();
            const sourceRect = atomResizePreviewRect(
              atom.rect,
              atom.resize,
              preview?.targetKey === atom.key ? preview : null,
              preview?.targetKey === atom.key ? activeHandle : undefined,
            );
            const mapped = visual.sourceRectToTargetBounds(sourceRect);
            const rect = {
              ...mapped,
              x: mapped.x + visual.target.target.rect.x,
              y: mapped.y + visual.target.target.rect.y,
            };
            if (!presentationRectsOverlap(rect, input.getViewport())) continue;
            const p0 = visual.placement.transform.targetPointToSource({
              x: 0,
              y: 0,
            });
            const px = visual.placement.transform.targetPointToSource({
              x: 1 / presentation.geometry.zoom,
              y: 0,
            });
            const py = visual.placement.transform.targetPointToSource({
              x: 0,
              y: 1 / presentation.geometry.zoom,
            });
            candidates.push({
              presentation,
              frame,
              block,
              atom,
              rect,
              address: visual.address,
              mapRect: (rect) => {
                const mapped = visual.sourceRectToTargetBounds(rect);
                return {
                  ...mapped,
                  x: mapped.x + visual.target.target.rect.x,
                  y: mapped.y + visual.target.target.rect.y,
                };
              },
              sourceUnitsPerClient: { x: px.x - p0.x, y: py.y - p0.y },
            });
          }
        }
      }
    }
    return (
      candidates.find(
        (candidate) =>
          presentation.selectionAddress?.targetId ===
            candidate.address.targetId &&
          presentation.selectionAddress?.placementId ===
            candidate.address.placementId,
      ) ??
      candidates[0] ??
      null
    );
  };
  const clear = () => {
    view = null;
    activeHandle = undefined;
    hud.hidden = true;
    root.remove();
    handles.clear();
    root.replaceChildren(previewImage, border, hud);
  };
  return {
    getTargetKey: () => view?.atom.key ?? null,
    resolveHandle(event: PointerEvent): CanvasResizeHandleReceipt | null {
      if (
        view === null ||
        input.getAccepted() !== view.presentation ||
        !(event.target instanceof doc.defaultView!.HTMLElement)
      )
        return null;
      const button = event.target.closest<HTMLButtonElement>(
        "[data-soeditor-atom-resize-handle]",
      );
      if (button === null || !root.contains(button)) return null;
      const handle = button.dataset.soeditorAtomResizeHandle;
      if (handle === undefined || handles.get(handle) !== button) return null;
      activeHandle = handle as NonNullable<LayoutHit["atomResize"]>["handle"];
      const baseConfig = view.atom.resize!;
      const rel = view.atom.relativeSize;
      const maxInlineWidth =
        rel?.maximumWidthFraction !== undefined && rel.widthFraction > 0
          ? (view.atom.rect.width / rel.widthFraction) *
            rel.maximumWidthFraction
          : undefined;
      const effectiveConfig =
        maxInlineWidth === undefined
          ? baseConfig
          : Object.freeze({
              ...baseConfig,
              maximumWidth: Math.min(
                baseConfig.maximumWidth ?? Infinity,
                maxInlineWidth,
              ),
            });
      return {
        frame: view.frame,
        sourcePoint: { x: view.atom.rect.x, y: view.atom.rect.y },
        sourceUnitsPerClient: view.sourceUnitsPerClient,
        hit: {
          block: view.block,
          offset: view.atom.end,
          lineIndex: 0,
          affinity: "downstream",
          region: "atom",
          gridPath: Object.freeze([]),
          atomResize: {
            handle: activeHandle,
            targetKey: view.atom.key,
            initialWidth: view.atom.rect.width,
            initialHeight: view.atom.rect.height,
            config: effectiveConfig,
            command: baseConfig.command,
          },
        },
      };
    },
    render(presentation: CanvasPresentationFrame | null): void {
      if (disposed) return;
      const currentPreview = input.getPreview();
      if (currentPreview === null) activeHandle = undefined;
      if (presentation === null) view = null;
      else if (view?.presentation === presentation) {
        const source = atomResizePreviewRect(
          view.atom.rect,
          view.atom.resize!,
          currentPreview?.targetKey === view.atom.key ? currentPreview : null,
          currentPreview?.targetKey === view.atom.key
            ? activeHandle
            : undefined,
        );
        view = { ...view, rect: view.mapRect(source) };
      } else view = resolveView(presentation);
      if (view === null) {
        clear();
        return;
      }
      if (!root.isConnected) input.overlayRoot.append(root);
      const zoom = presentation!.geometry.zoom;
      const r = {
        x: view.rect.x * zoom,
        y: view.rect.y * zoom,
        width: view.rect.width * zoom,
        height: view.rect.height * zoom,
      };
      const color = view.atom.interactionStyle?.resizeOutlineColor ?? "#2563eb";
      Object.assign(border.style, {
        left: `${r.x}px`,
        top: `${r.y}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
        borderColor: color,
      });
      const preview = currentPreview;
      const visual = view.atom.visual?.find((item) => item.kind === "image");
      previewImage.hidden =
        preview?.targetKey !== view.atom.key || visual?.kind !== "image";
      if (!previewImage.hidden && visual?.kind === "image") {
        if (previewImage.getAttribute("src") !== visual.src)
          previewImage.src = visual.src;
        Object.assign(previewImage.style, {
          left: `${r.x}px`,
          top: `${r.y}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
          objectFit: visual.fit,
          borderRadius: "4px",
        });
      }
      if (preview?.targetKey === view.atom.key) {
        hud.hidden = false;
        const w = Math.round(preview.width);
        const h = Math.round(preview.height);
        const rel = view.atom.relativeSize;
        if (
          rel?.maximumWidthFraction !== undefined &&
          preview.initialWidth > 0
        ) {
          const basePercent =
            (100 / rel.maximumWidthFraction) * rel.widthFraction;
          const pct = Math.round(
            (basePercent * preview.width) / preview.initialWidth,
          );
          hud.textContent = `${pct}% · ${w} × ${h} px`;
        } else {
          hud.textContent = `${w} × ${h} px`;
        }
        Object.assign(hud.style, {
          left: `${Math.max(8, r.x + r.width - 4)}px`,
          top: `${Math.max(8, r.y + r.height + 8)}px`,
        });
      } else {
        hud.hidden = true;
      }
      const present = new Set<string>();
      for (const { handle, bounds } of atomResizeHandleRects(r, {
        ...view.atom.resize!,
        handleSize: (view.atom.resize!.handleSize ?? 10) * zoom,
        handleInset: 0,
      })) {
        present.add(handle);
        let button = handles.get(handle);
        if (button === undefined) {
          button = doc.createElement("button");
          button.type = "button";
          button.tabIndex = -1;
          button.dataset.soeditorAtomResizeHandle = handle;
          button.setAttribute("aria-label", `调整大小 ${handle}`);
          handles.set(handle, button);
          root.append(button);
        }
        const targetSize = Math.max(24, bounds.width);
        button.style.cssText = `position:absolute;pointer-events:auto;touch-action:none;background:transparent;border:0;padding:0;left:${bounds.x + (bounds.width - targetSize) / 2}px;top:${bounds.y + (bounds.height - targetSize) / 2}px;width:${targetSize}px;height:${targetSize}px;cursor:${atomResizeCursor(handle)};`;
        let square = button.firstElementChild as HTMLElement | null;
        if (square === null) {
          square = doc.createElement("span");
          square.style.cssText =
            "position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);box-sizing:border-box;border:2px solid;pointer-events:none;";
          button.append(square);
        }
        Object.assign(square.style, {
          width: `${bounds.width}px`,
          height: `${bounds.height}px`,
          borderColor: color,
          backgroundColor:
            view.atom.interactionStyle?.resizeHandleColor ?? "#fff",
        });
      }
      for (const [handle, button] of handles)
        if (!present.has(handle)) {
          button.remove();
          handles.delete(handle);
        }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      clear();
    },
  };
}
