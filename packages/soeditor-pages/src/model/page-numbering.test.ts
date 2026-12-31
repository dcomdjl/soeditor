import { describe, expect, it } from "vitest";

import {
  DEFAULT_PAGE_NUMBERING,
  formatPageNumber,
  normalizePageNumbering,
  parsePageNumbering,
} from "./page-numbering.js";

describe("page numbering model", () => {
  it("normalizes and parses canonical numbering policies", () => {
    expect(normalizePageNumbering()).toBe(DEFAULT_PAGE_NUMBERING);
    expect(parsePageNumbering(undefined)).toBe(DEFAULT_PAGE_NUMBERING);
    expect(
      normalizePageNumbering({
        mode: "restart",
        startAt: 5,
        format: "upper-roman",
      }),
    ).toEqual({
      mode: "restart",
      startAt: 5,
      format: "upper-roman",
    });
  });

  it("rejects invalid mode, startAt, format, and unknown keys", () => {
    expect(() => normalizePageNumbering({ mode: "auto" as never })).toThrow();
    expect(() => normalizePageNumbering({ startAt: 0 })).toThrow();
    expect(() => normalizePageNumbering({ startAt: 1.5 })).toThrow();
    expect(() => normalizePageNumbering({ format: "hex" as never })).toThrow();
    expect(() => normalizePageNumbering({ extra: true } as never)).toThrow(
      /Unknown page numbering property/,
    );
  });

  it("formats decimal, roman, and simplified chinese page numbers", () => {
    expect(formatPageNumber(12, "decimal")).toBe("12");
    expect(formatPageNumber(4, "upper-roman")).toBe("IV");
    expect(formatPageNumber(14, "lower-roman")).toBe("xiv");
    expect(formatPageNumber(1999, "upper-roman")).toBe("MCMXCIX");
    expect(formatPageNumber(4000, "upper-roman")).toBe("4000");

    expect(formatPageNumber(1, "chinese-simplified")).toBe("一");
    expect(formatPageNumber(10, "chinese-simplified")).toBe("十");
    expect(formatPageNumber(15, "chinese-simplified")).toBe("十五");
    expect(formatPageNumber(20, "chinese-simplified")).toBe("二十");
    expect(formatPageNumber(105, "chinese-simplified")).toBe("一百零五");
    expect(formatPageNumber(1234, "chinese-simplified")).toBe("一千二百三十四");
  });
});
