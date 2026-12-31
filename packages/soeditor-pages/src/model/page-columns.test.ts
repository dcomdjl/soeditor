import { describe, expect, it } from "vitest";

import { normalizePageFormat } from "./page-format.js";
import {
  DEFAULT_PAGE_COLUMNS,
  normalizePageColumns,
  pageColumnWidth,
  parsePageColumns,
} from "./page-columns.js";

describe("page columns", () => {
  it("accepts only complete serialized columns while retaining an omitted default state", () => {
    expect(parsePageColumns(undefined)).toBe(DEFAULT_PAGE_COLUMNS);
    expect(parsePageColumns(DEFAULT_PAGE_COLUMNS)).toEqual(
      DEFAULT_PAGE_COLUMNS,
    );
    expect(() => parsePageColumns({ count: 2 })).toThrow(/count and gap/);
    expect(() => parsePageColumns({ gap: 20 })).toThrow(/count and gap/);
  });

  it("normalizes a frozen equal-width section policy", () => {
    expect(normalizePageColumns()).toEqual(DEFAULT_PAGE_COLUMNS);
    const columns = normalizePageColumns({ count: 3, gap: 18 });
    expect(columns).toEqual({ count: 3, gap: 18 });
    expect(Object.isFrozen(columns)).toBe(true);
  });

  it("keeps page format independent while deriving positive body width", () => {
    const format = normalizePageFormat({
      size: { width: 300, height: 400 },
      margins: { left: 30, right: 30, top: 40, bottom: 40 },
      headerDistance: 4,
      footerDistance: 4,
    });
    expect(
      pageColumnWidth(format, normalizePageColumns({ count: 2, gap: 20 })),
    ).toBe(110);
    expect(format).not.toHaveProperty("columns");
  });

  it("rejects invalid counts, gaps, serialization, and impossible geometry", () => {
    expect(() => normalizePageColumns({ count: 0 })).toThrow(/count/);
    expect(() => normalizePageColumns({ count: 13 })).toThrow(/count/);
    expect(() => normalizePageColumns({ count: 1.5 })).toThrow(/count/);
    expect(() => normalizePageColumns({ gap: -1 })).toThrow(/gap/);
    expect(() => parsePageColumns("two")).toThrow(/object/);

    const format = normalizePageFormat({
      size: { width: 120, height: 200 },
      margins: { left: 20, right: 20, top: 20, bottom: 20 },
      headerDistance: 4,
      footerDistance: 4,
    });
    expect(() =>
      pageColumnWidth(format, normalizePageColumns({ count: 3, gap: 50 })),
    ).toThrow(/positive body column width/);
  });
});
