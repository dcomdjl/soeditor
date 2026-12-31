import { defineCanvasNodeAdapter } from "@soeditor/surface-canvas/extension";

import { PageFieldNode } from "../../fields/page-field-node.js";
import {
  DEFAULT_PAGES_VISUAL_THEME,
  normalizePagesVisualTheme,
  type PagesVisualTheme,
} from "../../presentation/visual-theme.js";

const TABULAR_DIGIT_FEATURES = Object.freeze([
  Object.freeze({ tag: "tnum", value: 1 }),
]);

/** Fixed-width field placeholder; PagesComposeArtifact supplies each page's paint text. */
export function createPageFieldCanvasNodeAdapter(theme: PagesVisualTheme) {
  const snapshot = normalizePagesVisualTheme(theme);
  return defineCanvasNodeAdapter({
    id: "@soeditor/pages/page-field",
    node: PageFieldNode,
    editing: "atomic",
    project(node, context) {
      return context.atom(node, {
        // A repeated wide digit reserves deterministic inline geometry shared
        // by every physical instance of this header/footer source flow.
        text: "8".repeat(node.getReservedDigits()),
        textStyle: Object.freeze({
          color: snapshot.fieldForeground,
          // The placeholder and every page-local replacement share this style.
          // Fonts that expose OpenType `tnum` therefore give every digit the
          // same advance instead of making the reserved geometry value-shaped.
          fontFeatures: TABULAR_DIGIT_FEATURES,
        }),
        paintStyle: Object.freeze({
          background: Object.freeze({
            kind: "solid",
            color: snapshot.fieldSurface,
          }),
          borderRadius: snapshot.fieldRadius,
        }),
      });
    },
  });
}

export const PageFieldCanvasNodeAdapter = createPageFieldCanvasNodeAdapter(
  DEFAULT_PAGES_VISUAL_THEME,
);
