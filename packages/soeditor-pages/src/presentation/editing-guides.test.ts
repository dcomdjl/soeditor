import { describe, expect, it } from "vitest";
import { createPageEditingGuides, pageRegionRects } from "./editing-guides.js";
import { DEFAULT_PAGES_VISUAL_THEME } from "./visual-theme.js";
import { normalizePageFormat } from "../model/page-format.js";

describe("page editing presentation", () => {
  const format = normalizePageFormat({
    size: { width: 200, height: 300 },
    margins: { top: 40, bottom: 50, left: 20, right: 20 },
    headerDistance: 10,
    footerDistance: 10,
  });
  it("uses physical margin bands without changing the document format", () => {
    expect(pageRegionRects(format)).toEqual({
      header: { x: 0, y: 0, width: 200, height: 40 },
      body: { x: 0, y: 40, width: 200, height: 210 },
      footer: { x: 0, y: 250, width: 200, height: 50 },
    });
    const guides = createPageEditingGuides(format, DEFAULT_PAGES_VISUAL_THEME, {
      header: true,
      body: false,
      footer: false,
    });
    const masks = guides.filter((item) => item.opacity !== undefined);
    expect(masks).toEqual([
      {
        rect: { x: 20, y: 40, width: 160, height: 210 },
        color: "#ffffff",
        opacity: 0.4,
        layer: "foreground",
      },
      {
        rect: { x: 20, y: 250, width: 160, height: 50 },
        color: "#ffffff",
        opacity: 0.4,
        layer: "foreground",
      },
    ]);
    const lines = guides.filter((item) => item.opacity === undefined);
    expect(lines[0]!.rect.x).toBe(0);
    expect(lines.at(-1)!.rect.x + 8).toBe(format.size.width);
    expect(
      guides
        .filter((item) => item.opacity === undefined)
        .every((item) => item.rect.y === 39),
    ).toBe(true);
  });
  it("allows clean presentation without any editing decoration", () => {
    expect(
      createPageEditingGuides(
        format,
        { ...DEFAULT_PAGES_VISUAL_THEME, editingAppearance: null },
        { header: true, body: false, footer: false },
      ),
    ).toEqual([]);
  });
});
