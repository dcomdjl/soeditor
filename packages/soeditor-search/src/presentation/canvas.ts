import type { CanvasTransientRangeOverlaySource } from "@soeditor/surface-canvas/extension";

import type { SearchOutput, SearchSnapshot } from "../model/types.js";
import type { SearchVisualTheme } from "./visual-theme.js";

export function createCanvasSearchRangeSource(
  search: SearchOutput,
  theme: SearchVisualTheme,
): CanvasTransientRangeOverlaySource {
  const ordinaryStyle = Object.freeze({
    caretColor: "transparent",
    selectionColor: theme.matchBackground,
  });
  const activeStyle = Object.freeze({
    caretColor: "transparent",
    selectionColor: theme.activeMatchBackground,
  });
  let previous: SearchSnapshot | null = null;
  let ranges: ReturnType<CanvasTransientRangeOverlaySource["getSnapshot"]> =
    Object.freeze([]);
  return Object.freeze({
    id: "@soeditor/search/matches",
    getSnapshot: () => {
      const snapshot = search.getSnapshot();
      if (snapshot === previous) return ranges;
      ranges = Object.freeze(
        snapshot.matches.map((match, index) =>
          Object.freeze({
            id: match.id,
            anchor: match.anchor,
            focus: match.focus,
            style: index === snapshot.activeIndex ? activeStyle : ordinaryStyle,
          }),
        ),
      );
      previous = snapshot;
      return ranges;
    },
    subscribe: search.subscribe,
  });
}
