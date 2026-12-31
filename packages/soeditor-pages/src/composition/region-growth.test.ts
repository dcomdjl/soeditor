import { describe, expect, it } from "vitest";
import {
  composePagesDocumentForTest as compose,
  createFlow,
} from "../tests/support/pages-composition-fixtures.js";
import { normalizePageFormat } from "../model/page-format.js";

describe("header/footer growth and body pagination", () => {
  it("repaginates body at the derived capacity and restores breaks after shrinking", () => {
    const format = normalizePageFormat({
      size: { width: 300, height: 240 },
      margins: { top: 40, bottom: 40, left: 20, right: 20 },
      headerDistance: 10,
      footerDistance: 10,
    });
    const section = {
      key: "section",
      format,
      bodyFlowId: "body",
      templates: new Map([
        ["default", { headerFlowId: "header", footerFlowId: "footer" }],
      ]),
    };
    const body = createFlow(
      "body",
      "body",
      Array.from({ length: 20 }, () => "body"),
      260,
    );
    const header = createFlow("header", "header", ["header"], 260);
    const footer = createFlow("footer", "footer", ["footer"], 260);
    const base = compose([section], [body, header, footer], {
      viewportWidth: 400,
    });
    const tall = createFlow(
      "header",
      "header",
      ["one", "two", "three", "four"],
      260,
    );
    const grown = compose(
      [section],
      [body, tall, footer],
      { viewportWidth: 400 },
      base,
    );
    const geometry = grown.sectionArtifacts
      .get("section")!
      .regionLayouts.get("default")!;
    expect(geometry.bodyTop).toBeGreaterThan(format.margins.top);
    expect(grown.pages.length).toBeGreaterThan(base.pages.length);
    expect(
      grown.targets[0]!.placements.find((item) => item.flowId === "body")!.rect
        .y,
    ).toBe(geometry.bodyTop);
    expect(grown.sectionArtifacts.get("section")!.bodyFragmentation.flow).toBe(
      body,
    );
    const restored = compose(
      [section],
      [body, header, footer],
      { viewportWidth: 400 },
      grown,
    );
    expect(
      restored.pages.map((page) => [page.bodySourceStart, page.bodySourceEnd]),
    ).toEqual(
      base.pages.map((page) => [page.bodySourceStart, page.bodySourceEnd]),
    );
    const tallFooter = createFlow(
      "footer",
      "footer",
      ["one", "two", "three", "four"],
      260,
    );
    const foot = compose(
      [section],
      [body, header, tallFooter],
      { viewportWidth: 400 },
      restored,
    );
    expect(
      foot.sectionArtifacts.get("section")!.regionLayouts.get("default")!
        .bodyBottom,
    ).toBeLessThan(240 - 40);
  });
});
