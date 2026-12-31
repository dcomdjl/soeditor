import { normalizeCanvasColorToken } from "@soeditor/surface-canvas/extension";

export interface LinkVisualTheme {
  /** Shared DOM/Canvas resting text and underline color. */
  readonly color: string;
  /** DOM-only pointer hover glyph color. */
  readonly hoverColor: string;
  /** DOM-only pointer active glyph color. */
  readonly pressedColor: string;
  /** Shared DOM/Canvas hover background surface (Canvas-safe color token). */
  readonly hoverSurface: string;
  /** Shared DOM/Canvas pressed background surface (Canvas-safe color token). */
  readonly pressedSurface: string;
  /** DOM-only keyboard focus background surface. */
  readonly focusSurface: string;
  /** DOM-only keyboard focus ring color. */
  readonly focusRing: string;
}

export type LinkVisualThemeInput = Partial<LinkVisualTheme>;

export const DEFAULT_LINK_VISUAL_THEME: Readonly<LinkVisualTheme> =
  Object.freeze({
    color: "#2563eb",
    hoverColor: "#1d4ed8",
    pressedColor: "#1e40af",
    hoverSurface: "rgba(37, 99, 235, 0.08)",
    pressedSurface: "rgba(37, 99, 235, 0.14)",
    focusSurface: "#eff6ff",
    focusRing: "rgb(37 99 235 / 20%)",
  });

const THEME_KEYS = [
  "color",
  "hoverColor",
  "pressedColor",
  "hoverSurface",
  "pressedSurface",
  "focusSurface",
  "focusRing",
] as const satisfies readonly (keyof LinkVisualTheme)[];

const ALLOWED_THEME_KEYS: ReadonlySet<PropertyKey> = new Set(THEME_KEYS);

const CANVAS_COLOR_KEYS: ReadonlySet<keyof LinkVisualTheme> = new Set([
  "color",
  "hoverSurface",
  "pressedSurface",
]);

/**
 * Config trust boundary: accept an omitted or partial plain object containing
 * only known enumerable data properties (never invoking accessors) and return
 * a frozen, normalized snapshot.
 */
export function normalizeLinkVisualTheme(
  theme: LinkVisualThemeInput = {},
): LinkVisualTheme {
  const label = "@soeditor/link visualTheme";
  const prototype =
    typeof theme === "object" && theme !== null && !Array.isArray(theme)
      ? (Object.getPrototypeOf(theme) as unknown)
      : undefined;
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object`);
  }
  const value: Record<keyof LinkVisualTheme, string> = {
    ...DEFAULT_LINK_VISUAL_THEME,
  };
  for (const key of Reflect.ownKeys(theme)) {
    if (!ALLOWED_THEME_KEYS.has(key)) {
      throw new TypeError(
        `${label} contains an unsupported property; allowed keys are ${THEME_KEYS.join(", ")}`,
      );
    }
    const descriptor = Object.getOwnPropertyDescriptor(theme, key);
    if (descriptor?.enumerable !== true || !("value" in descriptor)) {
      throw new TypeError(
        `${label}.${String(key)} must be an enumerable data property`,
      );
    }
    if (descriptor.value !== undefined) {
      value[key as keyof LinkVisualTheme] = descriptor.value as string;
    }
  }
  for (const key of THEME_KEYS) {
    if (CANVAS_COLOR_KEYS.has(key)) {
      try {
        value[key] = normalizeCanvasColorToken(value[key]);
      } catch (error) {
        throw new TypeError(
          `${label}.${key} must be a supported Canvas color token`,
          { cause: error },
        );
      }
    } else {
      const token = value[key];
      if (
        typeof token !== "string" ||
        token.trim().length === 0 ||
        token.length > 256 ||
        /[\u0000-\u001f\u007f]/u.test(token)
      ) {
        throw new TypeError(`${label}.${key} must be a non-empty CSS token`);
      }
      value[key] = token.trim();
    }
  }
  return Object.freeze(value);
}

/** Compile an already normalized theme into editor-root CSS variables. */
export function compileLinkDomCssVariables(
  theme: LinkVisualTheme,
): Readonly<Record<`--${string}`, string>> {
  return Object.freeze({
    "--soeditor-link-color": theme.color,
    "--soeditor-link-hover-color": theme.hoverColor,
    "--soeditor-link-pressed-color": theme.pressedColor,
    "--soeditor-link-hover-surface": theme.hoverSurface,
    "--soeditor-link-pressed-surface": theme.pressedSurface,
    "--soeditor-link-focus-surface": theme.focusSurface,
    "--soeditor-link-focus-ring": theme.focusRing,
  });
}

export function linkVisualThemeToDomCssVariables(
  theme?: LinkVisualThemeInput,
): Readonly<Record<`--${string}`, string>> {
  return compileLinkDomCssVariables(normalizeLinkVisualTheme(theme));
}
