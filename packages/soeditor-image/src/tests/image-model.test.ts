import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_IMAGE_WRAP_MARGIN,
  MAX_IMAGE_BORDER_RADIUS,
  MAX_IMAGE_BORDER_WIDTH,
  MAX_IMAGE_WRAP_MARGIN,
  mergeImageProperties,
  normalizeImageProperties,
  normalizeImageWrapMargin,
  type ImageNodeInput,
} from "../model/image-definition.js";
import { imageAspectRatioBounds } from "../model/image-dimension-policy.js";

const input = { src: "/image.png", alt: "Image" };

describe("image definition and size policy", () => {
  it("reuses only owned immutable definitions and preserves patch semantics", () => {
    const definition = normalizeImageProperties(input);
    expect(Object.isFrozen(definition)).toBe(true);
    expect(normalizeImageProperties(definition)).toBe(definition);
    expect(mergeImageProperties(definition, {})).toBe(definition);
    expect(mergeImageProperties(definition, { alt: "Image" })).toBe(definition);
    const changed = mergeImageProperties(definition, {
      title: "Title",
      width: 400,
    });
    expect(changed).toMatchObject({ title: "Title", width: 400 });
    expect(mergeImageProperties(changed, { title: "" }).title).toBeUndefined();
    expect(
      mergeImageProperties(changed, { width: undefined } as never).width,
    ).toBe(320);
    expect(definition).toMatchObject({ width: 320, alt: "Image" });

    const getter = vi.fn(() => "/unsafe.png");
    const frozenAccessor = Object.freeze(
      Object.defineProperty({ alt: "" }, "src", {
        enumerable: true,
        get: getter,
      }),
    );
    expect(() =>
      normalizeImageProperties(frozenAccessor as ImageNodeInput),
    ).toThrow();
    expect(getter).not.toHaveBeenCalled();
  });

  it.each([
    "width",
    "height",
    "alignment",
    "textWrap",
    "fit",
    "preserveAspectRatio",
  ])(
    "rejects explicit null for %s instead of silently defaulting",
    (property) => {
      expect(() =>
        normalizeImageProperties({ ...input, [property]: null }),
      ).toThrow();
      expect(() =>
        mergeImageProperties(normalizeImageProperties(input), {
          [property]: null,
        }),
      ).toThrow();
    },
  );

  it("finds a feasible aspect-ratio interval across both axes", () => {
    const policy = {
      minimumWidth: 40,
      minimumHeight: 30,
      maximumWidth: 500,
      maximumHeight: 400,
    };
    expect(imageAspectRatioBounds({ width: 200, height: 100 }, policy)).toEqual(
      {
        ratio: 2,
        minimumWidth: 60,
        maximumWidth: 500,
      },
    );
    expect(
      imageAspectRatioBounds({ width: 16384, height: 1 }, policy),
    ).toBeNull();
    expect(
      imageAspectRatioBounds({ width: 1, height: 16384 }, policy),
    ).toBeNull();
    expect(
      imageAspectRatioBounds({ width: 1e-320, height: 100 }, policy),
    ).toBeNull();
  });

  it("validates paired natural dimensions, per-image border styling, and wrap margin bounds", () => {
    const styled = normalizeImageProperties({
      ...input,
      naturalWidth: 800,
      naturalHeight: 600,
      borderColor: "#2563eb",
      borderWidth: 2,
      borderRadius: 12,
    });
    expect(styled).toMatchObject({
      naturalWidth: 800,
      naturalHeight: 600,
      borderColor: "#2563eb",
      borderWidth: 2,
      borderRadius: 12,
    });

    // Clearing optional border & natural fields via null returns clean defaults.
    const cleared = mergeImageProperties(styled, {
      naturalWidth: null,
      naturalHeight: null,
      borderColor: null,
      borderWidth: null,
      borderRadius: null,
    });
    expect(cleared.naturalWidth).toBeUndefined();
    expect(cleared.naturalHeight).toBeUndefined();
    expect(cleared.borderColor).toBeUndefined();
    expect(cleared.borderWidth).toBeUndefined();
    expect(cleared.borderRadius).toBeUndefined();

    // Unpaired natural dimensions are rejected.
    expect(() =>
      normalizeImageProperties({ ...input, naturalWidth: 400 }),
    ).toThrow();
    expect(() =>
      normalizeImageProperties({ ...input, naturalHeight: 300 }),
    ).toThrow();
    expect(() =>
      mergeImageProperties(styled, { naturalWidth: null }),
    ).toThrow();

    // Border zero (borderless) is allowed; out-of-range values and unsafe colors are rejected.
    expect(
      normalizeImageProperties({
        ...input,
        borderWidth: 0,
        borderRadius: 0,
        borderColor: "transparent",
      }),
    ).toMatchObject({
      borderWidth: 0,
      borderRadius: 0,
      borderColor: "transparent",
    });
    expect(() =>
      normalizeImageProperties({
        ...input,
        borderWidth: MAX_IMAGE_BORDER_WIDTH + 1,
      }),
    ).toThrow();
    expect(() =>
      normalizeImageProperties({
        ...input,
        borderRadius: MAX_IMAGE_BORDER_RADIUS + 1,
      }),
    ).toThrow();
    expect(() =>
      normalizeImageProperties({
        ...input,
        borderColor: "url(javascript:alert(1))",
      }),
    ).toThrow();

    // Wrap margin bounds.
    expect(normalizeImageWrapMargin(DEFAULT_IMAGE_WRAP_MARGIN)).toBe(
      DEFAULT_IMAGE_WRAP_MARGIN,
    );
    expect(normalizeImageWrapMargin(0)).toBe(0);
    expect(normalizeImageWrapMargin(MAX_IMAGE_WRAP_MARGIN)).toBe(
      MAX_IMAGE_WRAP_MARGIN,
    );
    expect(() => normalizeImageWrapMargin(-1)).toThrow();
    expect(() => normalizeImageWrapMargin(Number.NaN)).toThrow();
    expect(() => normalizeImageWrapMargin(MAX_IMAGE_WRAP_MARGIN + 1)).toThrow();
  });
});
