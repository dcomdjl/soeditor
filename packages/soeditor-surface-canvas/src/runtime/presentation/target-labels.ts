import type { CanvasVisualTarget } from "@soeditor/render-kernel";

/** Accepted target labels share raster placement/lifetime, never document flow. */
export function createCanvasTargetLabels(root: HTMLElement) {
  const layers = new Map<string, HTMLDivElement>();
  const remove = (id: string) => {
    layers.get(id)?.remove();
    layers.delete(id);
  };
  return {
    update(target: CanvasVisualTarget, zoom: number): void {
      const rect = target.rect;
      const labels = target.appearance?.labels ?? [];
      if (labels.length === 0) {
        remove(target.id);
        return;
      }
      const layer =
        layers.get(target.id) ?? root.ownerDocument.createElement("div");
      layer.dataset.soeditorCanvasTargetLabels = target.id;
      layer.style.cssText = `position:absolute;pointer-events:none;left:${rect.x * zoom}px;top:${rect.y * zoom}px;width:${rect.width * zoom}px;height:${rect.height * zoom}px;overflow:hidden;`;
      layer.replaceChildren(
        ...labels.map((label) => {
          const element = root.ownerDocument.createElement("span");
          element.textContent = label.text;
          element.style.cssText = `position:absolute;pointer-events:none;user-select:none;left:${label.x * zoom}px;top:${label.y * zoom}px;transform:${label.placement === "above" ? "translateY(-100%)" : "none"};font:12px/1.5 system-ui,sans-serif;padding:1px 5px;border:1px solid currentColor;border-radius:2px;white-space:nowrap;`;
          element.style.color = label.color;
          element.style.backgroundColor = label.background;
          return element;
        }),
      );
      if (!layers.has(target.id)) {
        root.append(layer);
        layers.set(target.id, layer);
      }
    },
    remove,
    dispose(): void {
      for (const id of layers.keys()) remove(id);
    },
  };
}
