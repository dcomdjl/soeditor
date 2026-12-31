import { $getSelection, $isRangeSelection, type LexicalEditor } from "lexical";
import { createDOMRange } from "@lexical/selection";
import { RESOLVE_CANVAS_SELECTION_RECTS_COMMAND } from "@soeditor/surface-canvas/extension";

export interface TextFormatToolbarRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function resolveTextFormatToolbarRect(
  editor: LexicalEditor,
  container: HTMLElement,
  surfaceMode: "dom" | "canvas",
): TextFormatToolbarRect | null {
  let rects: readonly TextFormatToolbarRect[] = [];
  let backward = false;
  editor.read("latest", () => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection) || selection.isCollapsed()) return;
    backward = selection.isBackward();
    if (surfaceMode === "dom") {
      const root = editor.getRootElement();
      if (root === null || !root.isConnected) return;
      const range = createDOMRange(
        editor,
        selection.anchor.getNode(),
        selection.anchor.offset,
        selection.focus.getNode(),
        selection.focus.offset,
      );
      rects = range === null ? [] : [...range.getClientRects()];
    }
  });
  if (surfaceMode === "canvas")
    editor.dispatchCommand(RESOLVE_CANVAS_SELECTION_RECTS_COMMAND, {
      resolve: (value) => {
        rects = value;
      },
    });
  const bounds = container.getBoundingClientRect();
  const view = container.ownerDocument.defaultView;
  if (view === null) return null;
  const visible = rects.filter(
    (rect) =>
      rect.width > 0 &&
      rect.height > 0 &&
      rect.x < Math.min(bounds.right, view.innerWidth) &&
      rect.x + rect.width > Math.max(bounds.left, 0) &&
      rect.y < Math.min(bounds.bottom, view.innerHeight) &&
      rect.y + rect.height > Math.max(bounds.top, 0),
  );
  const rect = backward ? visible[0] : visible.at(-1);
  return rect === undefined
    ? null
    : Object.freeze({
        x: Math.max(rect.x, bounds.left, 0),
        y: Math.max(rect.y, bounds.top, 0),
        width:
          Math.min(rect.x + rect.width, bounds.right, view.innerWidth) -
          Math.max(rect.x, bounds.left, 0),
        height:
          Math.min(rect.y + rect.height, bounds.bottom, view.innerHeight) -
          Math.max(rect.y, bounds.top, 0),
      });
}
