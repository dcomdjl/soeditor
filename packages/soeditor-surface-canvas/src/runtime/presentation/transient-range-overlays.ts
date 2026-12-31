import type { EditorState } from "lexical";

import type { CanvasTransientRangeOverlaySource } from "../../extension/canvas-transient-range-overlay.js";
import type {
  CanvasSceneModel,
  CanvasTransientRangeOverlaySnapshot,
} from "@soeditor/render-kernel";
import { readLogicalRangeOffsets } from "../selection/selection-reader.js";
import { resolveVisualGeometry } from "../selection/selection-views.js";

/**
 * Resolve external logical ranges only against one accepted EditorState/scene.
 * Stale points are omitted instead of being approximated through a newer tree.
 */
export function deriveTransientRangeOverlaySnapshots(
  editorState: EditorState,
  scene: CanvasSceneModel,
  sources: readonly CanvasTransientRangeOverlaySource[],
): readonly CanvasTransientRangeOverlaySnapshot[] {
  const result: CanvasTransientRangeOverlaySnapshot[] = [];
  for (const source of sources) {
    for (const overlay of source.getSnapshot()) {
      let resolved: CanvasTransientRangeOverlaySnapshot | null = null;
      for (const story of scene.stories) {
        const range = readLogicalRangeOffsets(
          editorState,
          story.layout.blocks,
          overlay.anchor,
          overlay.focus,
        );
        if (range === null) {
          continue;
        }
        const geometry = resolveVisualGeometry(story.layout.blocks, range);
        resolved = Object.freeze({
          id: JSON.stringify([source.id, overlay.id]),
          segments: Object.freeze(
            (geometry.selection?.segments ?? []).map((segment) =>
              Object.freeze({ ...segment }),
            ),
          ),
          focus: Object.freeze({ ...range.focus }),
          selectionColor: overlay.style.selectionColor,
          caretColor: overlay.style.caretColor,
          ...(overlay.label === undefined ? {} : { label: overlay.label }),
        });
        break;
      }
      if (resolved !== null) {
        result.push(resolved);
      }
    }
  }
  return Object.freeze(result);
}
