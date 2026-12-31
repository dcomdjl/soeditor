import type { EditorState } from "lexical";

import type {
  CanvasSceneModel,
  CanvasSceneStoryLayout,
} from "@soeditor/render-kernel";
import { readSelectionOffsets } from "../selection/selection-reader.js";
import { readBlockGridSelectionView } from "../selection/selection-views.js";

/** Resolve the active scene story from the current Lexical selection. */
export function storyForSceneSelection(
  editorState: EditorState,
  scene: CanvasSceneModel,
  preferredStoryId: string | null,
): CanvasSceneStoryLayout | null {
  if (preferredStoryId !== null) {
    const preferred = scene.storiesById.get(preferredStoryId);
    if (
      preferred !== undefined &&
      selectionBelongsToStory(editorState, preferred)
    ) {
      return preferred;
    }
  }
  for (const story of scene.stories) {
    if (selectionBelongsToStory(editorState, story)) {
      return story;
    }
  }
  return scene.stories[0] ?? null;
}

function selectionBelongsToStory(
  editorState: EditorState,
  story: CanvasSceneStoryLayout,
): boolean {
  return (
    readSelectionOffsets(editorState, story.layout.blocks) !== null ||
    readBlockGridSelectionView(editorState, story.layout.blocks) !== null
  );
}
