import type { LexicalEditor } from "lexical";
import { RESOLVE_CANVAS_NODE_RECT_COMMAND } from "@soeditor/surface-canvas/extension";

export interface TableToolbarRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function intersect(
  a: TableToolbarRect,
  b: TableToolbarRect,
): TableToolbarRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** DOM geometry stays in DOM; Canvas reads accepted, source-backed occurrences. */
export function readTableToolbarAnchor(
  editor: LexicalEditor,
  container: HTMLElement,
  surfaceMode: "dom" | "canvas",
  tableKey: string,
  cellKeys: readonly string[] = [],
): TableToolbarRect | null {
  const bounds = container.getBoundingClientRect();
  const viewport = container.ownerDocument.defaultView;
  if (viewport === null || !container.isConnected) return null;
  const clip = intersect(bounds, {
    x: 0,
    y: 0,
    width: viewport.innerWidth,
    height: viewport.innerHeight,
  });
  if (clip === null) return null;
  const read = (key: string): TableToolbarRect | null => {
    if (surfaceMode === "canvas") {
      let result: TableToolbarRect | null = null;
      editor.dispatchCommand(RESOLVE_CANVAS_NODE_RECT_COMMAND, {
        nodeKey: key,
        scope: "owner",
        resolve: (rect) => {
          result = rect;
        },
      });
      return result;
    }
    const element = editor.getElementByKey(key);
    if (!element?.isConnected || !container.contains(element)) return null;
    let rect: TableToolbarRect | null = element.getBoundingClientRect();
    // Table's local scroll wrapper clips wide cells independently of the page.
    for (
      let parent = element.parentElement;
      parent !== null && parent !== container;
      parent = parent.parentElement
    ) {
      if (parent.classList.contains("soeditor-table-scrollable-wrapper")) {
        rect =
          rect === null
            ? null
            : intersect(rect, parent.getBoundingClientRect());
      }
    }
    return rect;
  };
  const table = read(tableKey);
  const visibleTable = table === null ? null : intersect(table, clip);
  if (visibleTable === null) return null;
  const cells = cellKeys.flatMap((key) => {
    const rect = read(key);
    // Only the current table occurrence may anchor a paginated panel.
    const visible = rect === null ? null : intersect(rect, visibleTable);
    return visible === null ? [] : [visible];
  });
  if (cells.length === 0) return visibleTable;
  const x = Math.min(...cells.map((rect) => rect.x));
  const y = Math.min(...cells.map((rect) => rect.y));
  return {
    x,
    y,
    width: Math.max(...cells.map((rect) => rect.x + rect.width)) - x,
    height: Math.max(...cells.map((rect) => rect.y + rect.height)) - y,
  };
}
