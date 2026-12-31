export interface TransientRangeLabelDomOverlayItem {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly label: string;
}

/** Surface-owned native labels for transient logical range active edges. */
export function createTransientRangeLabelDomOverlay(options: {
  readonly overlayRoot: HTMLElement;
}): {
  render(
    items: readonly TransientRangeLabelDomOverlayItem[],
    zoom: number,
  ): void;
  dispose(): void;
} {
  const root = options.overlayRoot.ownerDocument.createElement("div");
  root.dataset.soeditorTransientRangeLabels = "";
  root.setAttribute("aria-hidden", "true");
  root.style.cssText =
    "position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none;";
  options.overlayRoot.append(root);
  const elements = new Map<string, HTMLDivElement>();
  let disposed = false;

  const removeAll = (): void => {
    for (const element of elements.values()) {
      element.remove();
    }
    elements.clear();
  };

  return {
    render(items, zoom): void {
      if (disposed) {
        return;
      }
      const retained = new Set<string>();
      for (const item of items) {
        retained.add(item.id);
        let element = elements.get(item.id);
        if (element === undefined) {
          element = root.ownerDocument.createElement("div");
          element.dataset.soeditorTransientRangeLabel = item.id;
          element.style.cssText =
            "position:absolute;white-space:nowrap;max-width:240px;overflow:hidden;text-overflow:ellipsis;padding:2px 5px;border-radius:3px 3px 3px 0;color:#fff;font:600 11px/16px system-ui,sans-serif;box-shadow:0 1px 2px rgba(0,0,0,.18);transform:translateY(-100%);pointer-events:none;";
          root.append(element);
          elements.set(item.id, element);
        }
        element.textContent = item.label;
        element.style.left = `${item.x * zoom}px`;
        element.style.top = `${item.y * zoom}px`;
        element.style.background = item.color;
      }
      for (const [id, element] of elements) {
        if (!retained.has(id)) {
          element.remove();
          elements.delete(id);
        }
      }
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      removeAll();
      root.remove();
    },
  };
}
