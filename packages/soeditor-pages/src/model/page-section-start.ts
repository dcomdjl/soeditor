export type PageSectionStart = "next" | "odd" | "even";

export const DEFAULT_PAGE_SECTION_START: PageSectionStart = "next";

export function normalizePageSectionStart(value: unknown): PageSectionStart {
  if (value === undefined) {
    return DEFAULT_PAGE_SECTION_START;
  }
  if (value === "next" || value === "odd" || value === "even") {
    return value;
  }
  throw new TypeError('Page section start must be "next", "odd", or "even"');
}
