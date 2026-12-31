import type {
  ListOrderedMarkerFontWeight,
  ListVisualTheme,
} from "./visual-theme.js";

export interface ListPresentationMetrics {
  readonly markerInlineSize: number;
  readonly markerGap: number;
  readonly checklistSize: number;
  readonly checklistBorderWidth: number;
  readonly checklistBorderRadius: number;
}

export type ListPresentationMetricsInput = Partial<ListPresentationMetrics>;

export interface ListNormalizedPoint {
  readonly x: number;
  readonly y: number;
}

export interface ListRenderPlan {
  readonly marker: Readonly<{
    readonly color: string;
    readonly orderedFontWeight: ListOrderedMarkerFontWeight;
    readonly bulletGlyphs: readonly [string, string, string];
    readonly metrics: ListPresentationMetrics;
  }>;
  readonly checkedTextColor: string;
  readonly checklist: Readonly<{
    readonly accent: string;
    readonly foreground: string;
    readonly border: string;
    readonly surface: string;
    readonly hoverSurface: string;
    readonly focusSurface: string;
    readonly focusRing: string;
    readonly hoverShadow: string;
    readonly checkmark: readonly ListNormalizedPoint[];
  }>;
}

export const DEFAULT_LIST_PRESENTATION_METRICS: Readonly<ListPresentationMetrics> =
  Object.freeze({
    markerInlineSize: 24,
    markerGap: 8,
    checklistSize: 20,
    checklistBorderWidth: 1,
    checklistBorderRadius: 4,
  });

const METRIC_KEYS = new Set<PropertyKey>([
  "markerInlineSize",
  "markerGap",
  "checklistSize",
  "checklistBorderWidth",
  "checklistBorderRadius",
]);

const DEFAULT_BULLET_GLYPHS = Object.freeze(["•", "◦", "▪"] as const);
const DEFAULT_CHECKMARK = Object.freeze([
  Object.freeze({ x: 0.22, y: 0.48 }),
  Object.freeze({ x: 0.42, y: 0.66 }),
  Object.freeze({ x: 0.75, y: 0.27 }),
  Object.freeze({ x: 0.84, y: 0.35 }),
  Object.freeze({ x: 0.43, y: 0.82 }),
  Object.freeze({ x: 0.14, y: 0.57 }),
] satisfies readonly ListNormalizedPoint[]);

export function normalizeListPresentationMetrics(
  input: ListPresentationMetricsInput = {},
): ListPresentationMetrics {
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype &&
      Object.getPrototypeOf(input) !== null)
  ) {
    throw new TypeError("@soeditor/list metrics must be a plain object");
  }
  const merged = { ...DEFAULT_LIST_PRESENTATION_METRICS };
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (
      !METRIC_KEYS.has(key) ||
      descriptor === undefined ||
      !descriptor.enumerable ||
      !("value" in descriptor)
    ) {
      throw new TypeError("@soeditor/list metrics has unsupported properties");
    }
    if (descriptor.value !== undefined) {
      merged[key as keyof ListPresentationMetrics] = descriptor.value as number;
    }
  }
  for (const [key, value] of Object.entries(merged)) {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 1024
    ) {
      throw new RangeError(
        `@soeditor/list metrics.${key} must be a finite number between 0 and 1024`,
      );
    }
  }
  if (merged.checklistSize === 0) {
    throw new RangeError(
      "@soeditor/list metrics.checklistSize must be greater than 0",
    );
  }
  if (merged.checklistBorderWidth > merged.checklistSize / 2) {
    throw new RangeError(
      "@soeditor/list metrics.checklistBorderWidth must not exceed half of checklistSize",
    );
  }
  if (merged.checklistBorderRadius > merged.checklistSize / 2) {
    throw new RangeError(
      "@soeditor/list metrics.checklistBorderRadius must not exceed half of checklistSize",
    );
  }
  return Object.freeze(merged);
}

/**
 * Immutable product-owned presentation truth shared by DOM, Canvas, and PDF export.
 * Inputs must already be normalized at the Extension/config boundary.
 */
export function createListRenderPlan(
  theme: ListVisualTheme,
  metrics: ListPresentationMetrics = DEFAULT_LIST_PRESENTATION_METRICS,
): ListRenderPlan {
  return Object.freeze({
    marker: Object.freeze({
      color: theme.markerColor,
      orderedFontWeight: theme.orderedMarkerFontWeight,
      bulletGlyphs: DEFAULT_BULLET_GLYPHS,
      metrics,
    }),
    checkedTextColor: theme.checkedTextColor,
    checklist: Object.freeze({
      accent: theme.checklist.accent,
      foreground: theme.checklist.foreground,
      border: theme.checklist.border,
      surface: theme.checklist.surface,
      hoverSurface: theme.checklist.hoverSurface,
      focusSurface: theme.checklist.focusSurface,
      focusRing: theme.checklist.focusRing,
      hoverShadow: theme.checklist.hoverShadow,
      checkmark: DEFAULT_CHECKMARK,
    }),
  });
}

/** Compile configurable theme and metric tokens into editor-root CSS variables. */
export function listRenderPlanToDomCssVariables(
  plan: ListRenderPlan,
): Readonly<Record<`--${string}`, string>> {
  const metrics = plan.marker.metrics;
  return Object.freeze({
    "--soeditor-list-marker-inline-size": `${metrics.markerInlineSize.toString()}px`,
    "--soeditor-list-marker-gap": `${metrics.markerGap.toString()}px`,
    "--soeditor-list-checklist-size": `${metrics.checklistSize.toString()}px`,
    "--soeditor-list-checklist-border-width": `${metrics.checklistBorderWidth.toString()}px`,
    "--soeditor-list-checklist-border-radius": `${metrics.checklistBorderRadius.toString()}px`,
    "--soeditor-list-marker-color": plan.marker.color,
    "--soeditor-list-ordered-marker-weight": String(
      plan.marker.orderedFontWeight,
    ),
    "--soeditor-list-muted-color": plan.checkedTextColor,
    "--soeditor-list-accent-color": plan.checklist.accent,
    "--soeditor-list-accent-foreground-color": plan.checklist.foreground,
    "--soeditor-list-border-color": plan.checklist.border,
    "--soeditor-list-surface-color": plan.checklist.surface,
    "--soeditor-list-hover-surface-color": plan.checklist.hoverSurface,
    "--soeditor-list-focus-surface-color": plan.checklist.focusSurface,
    "--soeditor-list-focus-ring-color": plan.checklist.focusRing,
    "--soeditor-list-hover-shadow-color": plan.checklist.hoverShadow,
  });
}
