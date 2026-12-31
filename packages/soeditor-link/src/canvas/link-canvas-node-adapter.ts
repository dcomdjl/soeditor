import { LinkNode } from "@lexical/link";

import {
  defineCanvasNodeAdapter,
  type CanvasNodeAdapter,
  type CanvasTextStyle,
  type CanvasTransientTextStyle,
} from "@soeditor/surface-canvas/extension";

import type { LinkVisualTheme } from "../presentation/visual-theme.js";

const LINK_TRANSIENT_BORDER_RADIUS = 3;

/** `theme` must already be normalized by the Extension config boundary. */
export function createLinkCanvasNodeAdapter(
  theme: LinkVisualTheme,
): CanvasNodeAdapter<LinkNode> {
  // The resting underline is fixed (solid, continuous, font-defined position).
  // SkParagraph reads `textDecorationThickness` as a font-defined multiplier,
  // so 1 is the counterpart of the DOM `from-font` declared in styles.css.
  const textStyle: CanvasTextStyle = Object.freeze({
    color: theme.color,
    textDecorations: Object.freeze(["underline"] as const),
    textDecorationColor: theme.color,
    textDecorationStyle: "solid",
    textDecorationThickness: 1,
  });
  const contentTransientStyle: CanvasTransientTextStyle = Object.freeze({
    hover: Object.freeze({
      background: Object.freeze({
        kind: "solid" as const,
        color: theme.hoverSurface,
      }),
      borderRadius: LINK_TRANSIENT_BORDER_RADIUS,
    }),
    pressed: Object.freeze({
      background: Object.freeze({
        kind: "solid" as const,
        color: theme.pressedSurface,
      }),
      borderRadius: LINK_TRANSIENT_BORDER_RADIUS,
    }),
  });
  return defineCanvasNodeAdapter({
    id: "@soeditor/link/LinkNode",
    node: LinkNode,
    editing: "text",
    project(node, context) {
      return context.inline(node, {
        children: context.projectChildren(node),
        textStyle,
        contentChromeGeometry: "tight",
        contentTransientStyle,
        transientScope: "owner",
      });
    },
  });
}
