import type {
  CanvasTargetDecoration,
  CanvasVisualTarget,
} from "@soeditor/surface-canvas/extension";
import type { PagesLabels } from "./labels.js";
import type { PageFormat } from "../model/page-format.js";
import type { PagesVisualTheme } from "./visual-theme.js";
import type { PageRegionLayout } from "../model/page-region-layout.js";

/** Physical activation bands are independent of text height and page replicas. */
export function pageRegionRects(
  format: PageFormat,
  layout?: Pick<PageRegionLayout, "bodyTop" | "bodyBottom">,
) {
  const { size, margins } = format;
  const bodyTop = layout?.bodyTop ?? margins.top;
  const bodyBottom = layout?.bodyBottom ?? size.height - margins.bottom;
  return Object.freeze({
    header: Object.freeze({
      x: 0,
      y: 0,
      width: size.width,
      height: bodyTop,
    }),
    body: Object.freeze({
      x: 0,
      y: bodyTop,
      width: size.width,
      height: bodyBottom - bodyTop,
    }),
    footer: Object.freeze({
      x: 0,
      y: bodyBottom,
      width: size.width,
      height: size.height - bodyBottom,
    }),
  });
}

/** View-only foreground rectangles; neither layout nor input is owned here. */
export function createPageEditingGuides(
  format: PageFormat,
  theme: PagesVisualTheme,
  active: Readonly<Record<"body" | "header" | "footer", boolean>>,
  layout?: Pick<PageRegionLayout, "bodyTop" | "bodyBottom">,
  surfaceColor?: string,
): readonly CanvasTargetDecoration[] {
  if (theme.editingAppearance === null) return Object.freeze([]);
  const opacity = theme.editingAppearance?.inactiveOpacity ?? 0.6;
  const color = theme.editingAppearance?.guideColor ?? "#64748b";
  const washColor = surfaceColor ?? theme.pageSurface;
  const regions = pageRegionRects(format, layout);
  const guides: CanvasTargetDecoration[] = [];
  const border = theme.pageBorder?.width ?? 0;
  for (const kind of ["header", "body", "footer"] as const) {
    if (!active[kind]) {
      guides.push(
        Object.freeze({
          rect: Object.freeze({
            ...regions[kind],
            x: Math.max(border, format.margins.left),
            y: Math.max(border, regions[kind].y),
            width: Math.max(
              0,
              format.size.width -
                Math.max(border, format.margins.left) -
                Math.max(border, format.margins.right),
            ),
            height: Math.max(
              0,
              Math.min(
                format.size.height - border,
                regions[kind].y + regions[kind].height,
              ) - Math.max(border, regions[kind].y),
            ),
          }),
          color: washColor,
          opacity: 1 - opacity,
          layer: "foreground",
        }),
      );
    }
    if (kind !== "body" && active[kind]) {
      const y = kind === "header" ? regions.body.y : regions.footer.y;
      for (let x = 0; x < format.size.width; x += 8) {
        guides.push(
          Object.freeze({
            rect: Object.freeze({
              x,
              y: Math.max(0, y - 1),
              width: Math.min(4, format.size.width - x),
              height: 1,
            }),
            color,
            layer: "foreground",
          }),
        );
      }
    }
  }
  return Object.freeze(guides);
}

type PageAppearance = NonNullable<CanvasVisualTarget["appearance"]>;

/**
 * Single owner of the view-only editing chrome layered over a page's paper:
 * inactive-story dimming, the active header/footer boundary and its label.
 * Composition decides which story is active; this function only paints it.
 */
export function createPageEditingAppearance(input: {
  readonly paper: PageAppearance;
  readonly format: PageFormat;
  readonly theme: PagesVisualTheme;
  readonly labels: PagesLabels;
  readonly layout: Pick<PageRegionLayout, "bodyTop" | "bodyBottom">;
  /** Which of this page's stories currently own the selection. */
  readonly active: Readonly<Record<"body" | "header" | "footer", boolean>>;
  /** Optional rich label (e.g. "首页页眉 · 第 2 节 · 与上一节相同"). */
  readonly activeRegionLabel?: string;
}): PageAppearance {
  const { format, theme, layout, active } = input;
  const surfaceColor = input.paper.background ?? theme.pageSurface;
  const activeRegion = active.header
    ? "header"
    : active.footer
      ? "footer"
      : null;
  const labels =
    theme.editingAppearance !== null && activeRegion !== null
      ? Object.freeze([
          Object.freeze({
            text:
              input.activeRegionLabel ??
              (activeRegion === "header"
                ? input.labels.header
                : input.labels.footer),
            x: Math.min(8, format.size.width / 2),
            y: Math.max(
              0,
              Math.min(
                format.size.height,
                activeRegion === "header"
                  ? layout.bodyTop + 3
                  : layout.bodyBottom - 3,
              ),
            ),
            placement:
              activeRegion === "header"
                ? ("below" as const)
                : ("above" as const),
            color: theme.editingAppearance?.guideColor ?? "#64748b",
            background: surfaceColor,
          }),
        ])
      : Object.freeze([]);
  return Object.freeze({
    ...input.paper,
    labels,
    decorations: Object.freeze([
      ...createPageEditingGuides(format, theme, active, layout, surfaceColor),
      ...(input.paper.decorations ?? []).map((item) =>
        Object.freeze({ ...item, layer: "foreground" as const }),
      ),
    ]),
  });
}
