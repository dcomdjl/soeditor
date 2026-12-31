import {
  normalizeImageVisualTheme,
  type ImageVisualTheme,
  type ImageVisualThemeInput,
} from "./visual-theme.js";

export interface ImageRenderPlan {
  readonly layout: {
    readonly figureMargin: number;
    readonly captionGap: number;
  };
  readonly image: {
    readonly surface: string;
    readonly border: string;
    readonly hoverBorder: string;
    readonly borderWidth: number;
    readonly borderRadius: number;
  };
  readonly focus: {
    readonly color: string;
    readonly width: number;
    readonly offset: number;
    readonly radius: number;
  };
  readonly resize: {
    readonly outline: string;
    readonly handle: string;
    readonly outlineWidth: number;
    readonly handleSize: number;
  };
}

export function createImageRenderPlan(
  theme: ImageVisualTheme,
): ImageRenderPlan {
  return Object.freeze({
    layout: Object.freeze({ figureMargin: 8, captionGap: 4 }),
    image: Object.freeze({
      surface: theme.surface,
      border: theme.border,
      hoverBorder: theme.hoverBorder,
      borderWidth: 1,
      borderRadius: theme.borderRadius,
    }),
    focus: Object.freeze({
      color: theme.resizeOutline,
      width: 2,
      offset: 2,
      radius: theme.borderRadius,
    }),
    resize: Object.freeze({
      outline: theme.resizeOutline,
      handle: theme.resizeHandle,
      outlineWidth: 2,
      handleSize: 10,
    }),
  });
}

export function imageVisualThemeToDomCssVariables(
  input: ImageVisualThemeInput = {},
): Readonly<Record<`--${string}`, string>> {
  return imageRenderPlanToDomCssVariables(
    createImageRenderPlan(normalizeImageVisualTheme(input)),
  );
}

export function imageRenderPlanToDomCssVariables(
  plan: ImageRenderPlan,
): Readonly<Record<`--${string}`, string>> {
  return Object.freeze({
    "--soeditor-image-figure-margin": `${plan.layout.figureMargin}px`,
    "--soeditor-image-caption-gap": `${plan.layout.captionGap}px`,
    "--soeditor-image-focus-color": plan.focus.color,
    "--soeditor-image-focus-width": `${plan.focus.width}px`,
    "--soeditor-image-focus-offset": `${plan.focus.offset}px`,
    "--soeditor-image-surface": plan.image.surface,
    "--soeditor-image-border": plan.image.border,
    "--soeditor-image-hover-border": plan.image.hoverBorder,
    "--soeditor-image-border-width": `${plan.image.borderWidth}px`,
    "--soeditor-image-resize-outline": plan.resize.outline,
    "--soeditor-image-resize-handle": plan.resize.handle,
    "--soeditor-image-resize-outline-width": `${plan.resize.outlineWidth}px`,
    "--soeditor-image-resize-handle-size": `${plan.resize.handleSize}px`,
    "--soeditor-image-radius": `${plan.image.borderRadius}px`,
  });
}
