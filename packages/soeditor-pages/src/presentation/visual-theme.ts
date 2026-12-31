import {
  normalizeCanvasColorToken,
  type CanvasBoxShadow,
  type CanvasTargetBorder,
} from "@soeditor/surface-canvas/extension";
import type { EditorRootCssVariables } from "@soeditor/core/surface";

import type { PagesCropMarksStyle } from "./crop-marks.js";

export interface PagesVisualTheme {
  /** View-only story feedback; null disables it for clean presentation. */
  readonly editingAppearance?: Readonly<{
    readonly inactiveOpacity: number;
    readonly guideColor: string;
  }> | null;
  /** Margin corner guide style; omitted uses defaults, null disables guides. */
  readonly cropMarks?: PagesCropMarksStyle | null;
  readonly pageSurface: string;
  /** Typed outer target shadow shared by DOM CSS and Canvas Surface shell. */
  readonly pageShadow: CanvasBoxShadow | null;
  /** Typed target border painted inside the page bounds on both surfaces. */
  readonly pageBorder: CanvasTargetBorder | null;
  readonly fieldForeground: string;
  readonly fieldSurface: string;
  /** Logical CSS pixels shared by DOM and Canvas field chrome. */
  readonly fieldRadius: number;
  readonly pageBreakColor: string;
}

export type PagesVisualThemeInput = Partial<PagesVisualTheme>;

const DEFAULT_CROP_MARKS_STYLE: PagesCropMarksStyle = Object.freeze({
  color: "#c0c0c0",
  width: 1,
  length: 22,
});

export const DEFAULT_PAGES_VISUAL_THEME: PagesVisualTheme = Object.freeze({
  pageSurface: "#ffffff",
  pageShadow: Object.freeze({
    color: "rgba(15, 23, 42, 0.16)",
    offsetX: 0,
    offsetY: 1,
    blurRadius: 4,
  }),
  pageBorder: null,
  cropMarks: DEFAULT_CROP_MARKS_STYLE,
  fieldForeground: "#334155",
  fieldSurface: "#f1f5f9",
  fieldRadius: 2,
  pageBreakColor: "#94a3b8",
});

export function normalizePagesVisualTheme(
  theme: PagesVisualThemeInput | PagesVisualTheme = DEFAULT_PAGES_VISUAL_THEME,
): PagesVisualTheme {
  if (theme === null || typeof theme !== "object" || Array.isArray(theme)) {
    throw new TypeError("@soeditor/pages visualTheme must be an object");
  }
  const merged: PagesVisualTheme = {
    ...DEFAULT_PAGES_VISUAL_THEME,
    ...theme,
  };
  if (!Number.isFinite(merged.fieldRadius) || merged.fieldRadius < 0) {
    throw new TypeError(
      "@soeditor/pages visualTheme.fieldRadius must be non-negative and finite",
    );
  }
  const editing =
    theme.editingAppearance === undefined
      ? { inactiveOpacity: 0.6, guideColor: "#64748b" }
      : theme.editingAppearance;
  if (
    editing !== null &&
    (typeof editing !== "object" ||
      !Number.isFinite(editing.inactiveOpacity) ||
      editing.inactiveOpacity < 0 ||
      editing.inactiveOpacity > 1)
  ) {
    throw new TypeError("Pages inactiveOpacity must be within [0, 1]");
  }
  return Object.freeze({
    editingAppearance:
      editing === null
        ? null
        : Object.freeze({
            inactiveOpacity: editing.inactiveOpacity,
            guideColor: colorToken(editing.guideColor, "editingAppearance"),
          }),
    cropMarks: normalizeCropMarks(
      theme.cropMarks === undefined
        ? DEFAULT_CROP_MARKS_STYLE
        : theme.cropMarks,
    ),
    pageSurface: colorToken(merged.pageSurface, "pageSurface"),
    pageShadow: normalizePageShadow(merged.pageShadow),
    pageBorder: normalizePageBorder(merged.pageBorder),
    fieldForeground: colorToken(merged.fieldForeground, "fieldForeground"),
    fieldSurface: colorToken(merged.fieldSurface, "fieldSurface"),
    fieldRadius: merged.fieldRadius,
    pageBreakColor: cssToken(merged.pageBreakColor, "pageBreakColor"),
  });
}

export function toPagesDomCssVariables(
  theme: PagesVisualTheme = DEFAULT_PAGES_VISUAL_THEME,
): EditorRootCssVariables {
  const normalized = normalizePagesVisualTheme(theme);
  return Object.freeze({
    "--soeditor-page-inactive-opacity": String(
      normalized.editingAppearance?.inactiveOpacity ?? 1,
    ),
    "--soeditor-page-region-guide-color":
      normalized.editingAppearance?.guideColor ?? "transparent",
    "--soeditor-page-surface": normalized.pageSurface,
    "--soeditor-page-shadow": pageShadowToCss(normalized.pageShadow),
    "--soeditor-page-border": pageBorderToCss(normalized.pageBorder),
    "--soeditor-page-border-width":
      normalized.pageBorder === null
        ? "0px"
        : `${normalized.pageBorder.width}px`,
    "--soeditor-page-crop-mark-color":
      normalized.cropMarks?.color ?? "transparent",
    "--soeditor-page-crop-mark-width":
      normalized.cropMarks === null || normalized.cropMarks === undefined
        ? "0px"
        : `${normalized.cropMarks.width}px`,
    "--soeditor-page-crop-mark-length":
      normalized.cropMarks === null || normalized.cropMarks === undefined
        ? "0px"
        : `${normalized.cropMarks.length}px`,
    "--soeditor-page-field-foreground": normalized.fieldForeground,
    "--soeditor-page-field-surface": normalized.fieldSurface,
    "--soeditor-page-field-radius": `${normalized.fieldRadius}px`,
    "--soeditor-page-break-color": normalized.pageBreakColor,
  });
}

function normalizeCropMarks(
  style: PagesCropMarksStyle | null,
): PagesCropMarksStyle | null {
  if (style === null) return null;
  if (
    typeof style !== "object" ||
    Array.isArray(style) ||
    !Number.isFinite(style.width) ||
    style.width <= 0 ||
    !Number.isFinite(style.length) ||
    style.length <= 0 ||
    style.width > style.length ||
    style.length > 10_000
  ) {
    throw new TypeError(
      "@soeditor/pages cropMarks requires 0 < width <= length <= 10000",
    );
  }
  return Object.freeze({
    color: colorToken(style.color, "cropMarks"),
    width: style.width,
    length: style.length,
  });
}

function cssToken(value: string, name: keyof PagesVisualTheme): string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.length > 512 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new TypeError(
      `@soeditor/pages visualTheme.${name} must be a non-empty CSS token`,
    );
  }
  return value;
}

function normalizePageShadow(
  shadow: PagesVisualTheme["pageShadow"],
): PagesVisualTheme["pageShadow"] {
  if (shadow === null) {
    return null;
  }
  if (typeof shadow !== "object" || Array.isArray(shadow)) {
    throw new TypeError(
      "@soeditor/pages visualTheme.pageShadow must be a shadow object or null",
    );
  }
  if (
    !Number.isFinite(shadow.offsetX) ||
    !Number.isFinite(shadow.offsetY) ||
    !Number.isFinite(shadow.blurRadius) ||
    shadow.blurRadius < 0 ||
    (shadow.spreadRadius !== undefined && !Number.isFinite(shadow.spreadRadius))
  ) {
    throw new TypeError(
      "@soeditor/pages visualTheme.pageShadow geometry must be finite and blurRadius must be non-negative",
    );
  }
  return Object.freeze({
    color: colorToken(shadow.color, "pageShadow"),
    offsetX: shadow.offsetX,
    offsetY: shadow.offsetY,
    blurRadius: shadow.blurRadius,
    ...(shadow.spreadRadius === undefined
      ? {}
      : { spreadRadius: shadow.spreadRadius }),
  });
}

function normalizePageBorder(
  border: PagesVisualTheme["pageBorder"],
): PagesVisualTheme["pageBorder"] {
  if (border === null) {
    return null;
  }
  if (typeof border !== "object" || Array.isArray(border)) {
    throw new TypeError(
      "@soeditor/pages visualTheme.pageBorder must be a border object or null",
    );
  }
  if (
    !Number.isFinite(border.width) ||
    border.width <= 0 ||
    border.width > 10_000
  ) {
    throw new TypeError(
      "@soeditor/pages visualTheme.pageBorder.width must be positive, finite and no greater than 10000",
    );
  }
  return Object.freeze({
    color: colorToken(border.color, "pageBorder"),
    width: border.width,
  });
}

function pageBorderToCss(border: PagesVisualTheme["pageBorder"]): string {
  return border === null ? "none" : `${border.width}px solid ${border.color}`;
}

function pageShadowToCss(shadow: PagesVisualTheme["pageShadow"]): string {
  return shadow === null
    ? "none"
    : `${shadow.offsetX}px ${shadow.offsetY}px ${shadow.blurRadius}px ${shadow.spreadRadius ?? 0}px ${shadow.color}`;
}

function colorToken(value: string, name: keyof PagesVisualTheme): string {
  try {
    return normalizeCanvasColorToken(value);
  } catch (error) {
    throw new TypeError(
      `@soeditor/pages visualTheme.${name} must be a supported Canvas color token: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
