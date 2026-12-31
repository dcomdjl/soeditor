export interface RenderColor {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

const MAX_CANVAS_COLOR_TOKEN_LENGTH = 256;
const DISALLOWED_CANVAS_COLOR_TOKEN_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const LEGACY_CSS_NAMED_COLORS: Readonly<Record<string, string>> = Object.freeze(
  {
    black: "#000000",
    silver: "#c0c0c0",
    gray: "#808080",
    white: "#ffffff",
    maroon: "#800000",
    red: "#ff0000",
    purple: "#800080",
    fuchsia: "#ff00ff",
    green: "#008000",
    lime: "#00ff00",
    olive: "#808000",
    yellow: "#ffff00",
    navy: "#000080",
    blue: "#0000ff",
    teal: "#008080",
    aqua: "#00ffff",
  },
);

/**
 * Normalize the exact color-token subset accepted by the SkParagraph
 * bridge. The returned token is safe to reuse in DOM CSS and Canvas DTOs.
 *
 * This deliberately does not resolve CSS variables or read computed style.
 */
export function normalizeCanvasColorToken(value: string): string {
  return parseCanvasColorToken(value).token;
}

/** Backend-neutral RGBA conversion shared by SkParagraph and export adapters. */
export function canvasColorTokenToRenderColor(value: string): RenderColor {
  return parseCanvasColorToken(value).color;
}

function parseCanvasColorToken(value: string): Readonly<{
  token: string;
  color: RenderColor;
}> {
  if (
    typeof value !== "string" ||
    value.length > MAX_CANVAS_COLOR_TOKEN_LENGTH ||
    DISALLOWED_CANVAS_COLOR_TOKEN_CHARACTERS.test(value)
  ) {
    throw unsupportedCanvasColorToken(value);
  }
  const token = value.trim();
  if (token.length === 0) {
    throw unsupportedCanvasColorToken(value);
  }
  const normalized = token.toLowerCase();
  if (normalized === "transparent") {
    return Object.freeze({
      token,
      color: Object.freeze({ red: 0, green: 0, blue: 0, alpha: 0 }),
    });
  }
  const named = LEGACY_CSS_NAMED_COLORS[normalized];
  const colorText = named ?? normalized;
  const hex = /^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/u.exec(
    colorText,
  )?.[1];
  if (hex !== undefined) {
    const expanded =
      hex.length === 3 || hex.length === 4
        ? [...hex].map((character) => character + character).join("")
        : hex;
    const alpha = expanded.length === 8 ? channel(expanded.slice(6, 8)) : 1;
    return Object.freeze({
      token,
      color: Object.freeze({
        red: channel(expanded.slice(0, 2)),
        green: channel(expanded.slice(2, 4)),
        blue: channel(expanded.slice(4, 6)),
        alpha,
      }),
    });
  }
  const rgb =
    /^rgb\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)$/u.exec(
      normalized,
    ) ??
    /^rgba\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)$/u.exec(
      normalized,
    );
  if (rgb !== null) {
    return Object.freeze({
      token,
      color: Object.freeze({
        red: rgbChannel(rgb[1]!),
        green: rgbChannel(rgb[2]!),
        blue: rgbChannel(rgb[3]!),
        alpha: rgb[4] === undefined ? 1 : unitChannel(rgb[4]),
      }),
    });
  }
  throw unsupportedCanvasColorToken(value);
}

function unsupportedCanvasColorToken(value: unknown): TypeError {
  return new TypeError(
    `Canvas color token must be hex, classic rgb(), classic rgba(), a legacy CSS named color or transparent: ${String(value)}`,
  );
}

function channel(value: string): number {
  return Number.parseInt(value, 16) / 255;
}

function rgbChannel(value: string): number {
  return Math.min(255, Math.max(0, Number.parseFloat(value))) / 255;
}

function unitChannel(value: string): number {
  return Math.min(1, Math.max(0, Number.parseFloat(value)));
}
