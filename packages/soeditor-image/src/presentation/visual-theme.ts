import { normalizeCanvasColorToken } from "@soeditor/surface-canvas/extension";

import { snapshotExactDataRecord } from "../model/exact-data-record.js";
import { MAX_IMAGE_BORDER_RADIUS } from "../model/image-definition.js";

export interface ImageVisualTheme {
  readonly surface: string;
  readonly border: string;
  readonly hoverBorder: string;
  readonly resizeOutline: string;
  readonly resizeHandle: string;
  readonly borderRadius: number;
}

export type ImageVisualThemeInput = Partial<ImageVisualTheme>;

export const DEFAULT_IMAGE_VISUAL_THEME: Readonly<ImageVisualTheme> =
  Object.freeze({
    surface: "#ffffff",
    border: "#cbd5e1",
    hoverBorder: "#2563eb",
    resizeOutline: "#2563eb",
    resizeHandle: "#ffffff",
    borderRadius: 4,
  });

const VISUAL_THEME_PROPERTIES = Object.freeze([
  "surface",
  "border",
  "hoverBorder",
  "resizeOutline",
  "resizeHandle",
  "borderRadius",
] as const satisfies readonly (keyof ImageVisualTheme)[]);
const VISUAL_THEME_PROPERTY_SET = new Set<string>(VISUAL_THEME_PROPERTIES);

export function normalizeImageVisualTheme(
  input: ImageVisualThemeInput = {},
): ImageVisualTheme {
  const label = "@soeditor/image visualTheme";
  const snapshot = snapshotExactDataRecord(
    input,
    label,
    VISUAL_THEME_PROPERTY_SET,
  );
  const value = <K extends keyof ImageVisualTheme>(
    name: K,
  ): ImageVisualTheme[K] => {
    const raw = snapshot[name];
    return (
      raw === undefined ? DEFAULT_IMAGE_VISUAL_THEME[name] : raw
    ) as ImageVisualTheme[K];
  };
  const color = (
    name: Exclude<keyof ImageVisualTheme, "borderRadius">,
  ): string => {
    const token = value(name);
    if (typeof token !== "string") {
      throw new TypeError(
        `@soeditor/image visualTheme.${name} must be a color string`,
      );
    }
    return normalizeCanvasColorToken(token);
  };
  const borderRadius = value("borderRadius");
  if (
    typeof borderRadius !== "number" ||
    !Number.isFinite(borderRadius) ||
    borderRadius < 0 ||
    borderRadius > MAX_IMAGE_BORDER_RADIUS
  ) {
    throw new TypeError(
      `@soeditor/image visualTheme.borderRadius must be finite and between 0 and ${MAX_IMAGE_BORDER_RADIUS.toString()}`,
    );
  }
  return Object.freeze({
    surface: color("surface"),
    border: color("border"),
    hoverBorder: color("hoverBorder"),
    resizeOutline: color("resizeOutline"),
    resizeHandle: color("resizeHandle"),
    borderRadius,
  });
}
