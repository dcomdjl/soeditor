import { describe, expect, it } from "vitest";
import { normalizePageFormat } from "./page-format.js";
import { resolvePageRegionLayout } from "./page-region-layout.js";

describe("content-sized page regions", () => {
  const format = normalizePageFormat({
    size: { width: 300, height: 300 },
    margins: { top: 40, bottom: 40, left: 20, right: 20 },
    headerDistance: 10,
    footerDistance: 10,
  });
  it("keeps minimum margins, grows in both directions and restores after deletion", () => {
    const baseline = resolvePageRegionLayout(
      format,
      { headerHeight: 20, footerHeight: 20 },
      20,
    );
    expect(baseline).toEqual({
      bodyTop: 40,
      bodyBottom: 260,
      bodyHeight: 220,
      headerRegionHeight: 30,
      footerRegionHeight: 30,
    });
    expect(
      resolvePageRegionLayout(
        format,
        { headerHeight: 80, footerHeight: 60 },
        20,
      ),
    ).toEqual({
      bodyTop: 90,
      bodyBottom: 230,
      bodyHeight: 140,
      headerRegionHeight: 80,
      footerRegionHeight: 60,
    });
    expect(
      resolvePageRegionLayout(format, { headerHeight: 0, footerHeight: 0 }, 20),
    ).toEqual(baseline);
    expect(format.margins).toEqual({
      top: 40,
      bottom: 40,
      left: 20,
      right: 20,
    });
  });
  it("bounds oversized auxiliary content while preserving a real body line", () => {
    const layout = resolvePageRegionLayout(
      format,
      { headerHeight: 1000, footerHeight: 1000 },
      24,
    );
    expect(layout.bodyHeight).toBeCloseTo(24);
    expect(layout.headerRegionHeight).toBeCloseTo(layout.footerRegionHeight);
    expect(layout.bodyTop).toBeLessThan(layout.bodyBottom);
  });
});
