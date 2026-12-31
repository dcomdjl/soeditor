import { normalizeCanvasColorToken } from "@soeditor/surface-canvas/extension";

import {
  createListRenderPlan,
  listRenderPlanToDomCssVariables,
  normalizeListPresentationMetrics,
  type ListPresentationMetricsInput,
} from "./render-plan.js";

export type ListOrderedMarkerFontWeight = "normal" | "bold" | number;

export interface ListChecklistVisualTheme {
  readonly accent: string;
  /** Check-path foreground rendered on the solid accent surface. */
  readonly foreground: string;
  readonly border: string;
  readonly surface: string;
  /** Shared DOM/Canvas hover chrome color. */
  readonly hoverSurface: string;
  /** DOM-only keyboard focus façade color. */
  readonly focusSurface: string;
  /** DOM-only keyboard focus ring color. */
  readonly focusRing: string;
  readonly hoverShadow: string;
}

export type ListChecklistVisualThemeInput = Partial<ListChecklistVisualTheme>;

export interface ListVisualTheme {
  readonly markerColor: string;
  readonly orderedMarkerFontWeight: ListOrderedMarkerFontWeight;
  readonly checkedTextColor: string;
  readonly checklist: ListChecklistVisualTheme;
}

export interface ListVisualThemeInput {
  readonly markerColor?: string;
  readonly orderedMarkerFontWeight?: ListOrderedMarkerFontWeight;
  readonly checkedTextColor?: string;
  readonly checklist?: ListChecklistVisualThemeInput;
}

export const DEFAULT_LIST_VISUAL_THEME: Readonly<ListVisualTheme> =
  Object.freeze({
    markerColor: "#64748b",
    orderedMarkerFontWeight: 600,
    checkedTextColor: "#64748b",
    checklist: Object.freeze({
      accent: "#2563eb",
      foreground: "#ffffff",
      border: "#cbd5e1",
      surface: "#ffffff",
      hoverSurface: "#f8fafc",
      focusSurface: "#eff6ff",
      focusRing: "rgb(37 99 235 / 20%)",
      hoverShadow: "rgba(37, 99, 235, 0.2)",
    }),
  });

const THEME_KEYS = new Set<PropertyKey>([
  "checkedTextColor",
  "checklist",
  "markerColor",
  "orderedMarkerFontWeight",
]);

const CHECKLIST_KEYS = new Set<PropertyKey>([
  "accent",
  "border",
  "focusRing",
  "focusSurface",
  "foreground",
  "hoverShadow",
  "hoverSurface",
  "surface",
]);

export function normalizeListVisualTheme(
  theme: ListVisualThemeInput = {},
): ListVisualTheme {
  assertKnownDataObject(theme, "visualTheme", THEME_KEYS);
  const rawChecklist = theme.checklist === undefined ? {} : theme.checklist;
  assertKnownDataObject(rawChecklist, "visualTheme.checklist", CHECKLIST_KEYS);

  const markerColor =
    theme.markerColor ?? DEFAULT_LIST_VISUAL_THEME.markerColor;
  const orderedWeight =
    theme.orderedMarkerFontWeight ??
    DEFAULT_LIST_VISUAL_THEME.orderedMarkerFontWeight;
  const checkedTextColor =
    theme.checkedTextColor ?? DEFAULT_LIST_VISUAL_THEME.checkedTextColor;

  const checklist = {
    ...DEFAULT_LIST_VISUAL_THEME.checklist,
    ...(rawChecklist.accent === undefined
      ? {}
      : { accent: rawChecklist.accent }),
    ...(rawChecklist.foreground === undefined
      ? {}
      : { foreground: rawChecklist.foreground }),
    ...(rawChecklist.border === undefined
      ? {}
      : { border: rawChecklist.border }),
    ...(rawChecklist.surface === undefined
      ? {}
      : { surface: rawChecklist.surface }),
    ...(rawChecklist.hoverSurface === undefined
      ? {}
      : { hoverSurface: rawChecklist.hoverSurface }),
    ...(rawChecklist.focusSurface === undefined
      ? {}
      : { focusSurface: rawChecklist.focusSurface }),
    ...(rawChecklist.focusRing === undefined
      ? {}
      : { focusRing: rawChecklist.focusRing }),
    ...(rawChecklist.hoverShadow === undefined
      ? {}
      : { hoverShadow: rawChecklist.hoverShadow }),
  };

  return Object.freeze({
    markerColor: canvasColorToken(markerColor, "markerColor"),
    orderedMarkerFontWeight: orderedMarkerFontWeight(orderedWeight),
    checkedTextColor: canvasColorToken(checkedTextColor, "checkedTextColor"),
    checklist: Object.freeze({
      accent: canvasColorToken(checklist.accent, "checklist.accent"),
      foreground: canvasColorToken(
        checklist.foreground,
        "checklist.foreground",
      ),
      border: canvasColorToken(checklist.border, "checklist.border"),
      surface: canvasColorToken(checklist.surface, "checklist.surface"),
      hoverSurface: canvasColorToken(
        checklist.hoverSurface,
        "checklist.hoverSurface",
      ),
      focusSurface: cssToken(checklist.focusSurface, "checklist.focusSurface"),
      focusRing: cssToken(checklist.focusRing, "checklist.focusRing"),
      hoverShadow: canvasColorToken(
        checklist.hoverShadow,
        "checklist.hoverShadow",
      ),
    }),
  });
}

function assertKnownDataObject(
  value: unknown,
  name: string,
  allowedKeys: ReadonlySet<PropertyKey>,
): asserts value is Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError(`@soeditor/list ${name} must be a plain object`);
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      !allowedKeys.has(key) ||
      descriptor === undefined ||
      !descriptor.enumerable ||
      !("value" in descriptor)
    ) {
      throw new TypeError(`@soeditor/list ${name} has unsupported properties`);
    }
  }
}

export function listVisualThemeToDomCssVariables(
  theme?: ListVisualThemeInput,
  metrics?: ListPresentationMetricsInput,
): Readonly<Record<`--${string}`, string>> {
  return listRenderPlanToDomCssVariables(
    createListRenderPlan(
      normalizeListVisualTheme(theme),
      normalizeListPresentationMetrics(metrics),
    ),
  );
}

function canvasColorToken(value: unknown, name: string): string {
  try {
    return normalizeCanvasColorToken(value as string);
  } catch (error) {
    throw new TypeError(
      `@soeditor/list visualTheme.${name} must be a supported Canvas color token`,
      { cause: error },
    );
  }
}

function cssToken(value: unknown, name: string): string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.length > 256 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new TypeError(
      `@soeditor/list visualTheme.${name} must be a non-empty CSS token`,
    );
  }
  return value.trim();
}

function orderedMarkerFontWeight(value: unknown): ListOrderedMarkerFontWeight {
  if (value === "normal" || value === "bold") {
    return value;
  }
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 1 ||
    value > 1_000
  ) {
    throw new TypeError(
      "@soeditor/list visualTheme.orderedMarkerFontWeight must be normal, bold, or a finite number between 1 and 1000",
    );
  }
  return value;
}
