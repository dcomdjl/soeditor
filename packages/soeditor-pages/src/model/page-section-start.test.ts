import { describe, expect, it } from "vitest";

import {
  DEFAULT_PAGE_SECTION_START,
  normalizePageSectionStart,
} from "./page-section-start.js";

describe("page section start", () => {
  it("normalizes the supported section start modes", () => {
    expect(normalizePageSectionStart(undefined)).toBe(
      DEFAULT_PAGE_SECTION_START,
    );
    expect(normalizePageSectionStart("next")).toBe("next");
    expect(normalizePageSectionStart("odd")).toBe("odd");
    expect(normalizePageSectionStart("even")).toBe("even");
  });

  it("rejects unsupported serialized values", () => {
    expect(() => normalizePageSectionStart("continuous")).toThrowError(
      'Page section start must be "next", "odd", or "even"',
    );
    expect(() => normalizePageSectionStart(1)).toThrow(TypeError);
  });
});
