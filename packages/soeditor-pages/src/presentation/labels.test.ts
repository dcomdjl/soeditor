import { describe, expect, it } from "vitest";

import {
  DEFAULT_PAGES_LABELS,
  normalizePagesLabels,
  pageTemplateLabel,
  toPagesLabelCssVariables,
} from "./labels.js";
import { normalizePageTemplateOptions } from "../model/page-template.js";

describe("Pages labels", () => {
  it("merges partial overrides over the default copy", () => {
    const labels = normalizePagesLabels({
      header: "Header",
      fields: { "page-number": "Page" },
    });
    expect(labels.header).toBe("Header");
    expect(labels.footer).toBe(DEFAULT_PAGES_LABELS.footer);
    expect(labels.fields["page-number"]).toBe("Page");
    expect(labels.fields["total-pages"]).toBe("总页数");
    expect(normalizePagesLabels(undefined)).toBe(DEFAULT_PAGES_LABELS);
    expect(() => normalizePagesLabels({ header: 1 } as never)).toThrow(
      /labels.header must be text/u,
    );
  });

  it("names variants the Word way", () => {
    const plain = normalizePageTemplateOptions();
    const oddEven = normalizePageTemplateOptions({ differentOddEven: true });
    const labels = DEFAULT_PAGES_LABELS;
    expect(pageTemplateLabel(labels, "header", "default", plain)).toBe("页眉");
    expect(pageTemplateLabel(labels, "header", "default", oddEven)).toBe(
      "奇数页页眉",
    );
    expect(pageTemplateLabel(labels, "footer", "first", plain)).toBe(
      "首页页脚",
    );
    expect(pageTemplateLabel(labels, "footer", "even", oddEven)).toBe(
      "偶数页页脚",
    );
  });

  it("exports field labels as escaped CSS strings", () => {
    const variables = toPagesLabelCssVariables(
      normalizePagesLabels({ fields: { "page-number": 'a"b\\c' } }),
    );
    expect(variables["--soeditor-page-label-field-page-number"]).toBe(
      '"a\\"b\\\\c"',
    );
    expect(variables["--soeditor-page-label-field-total-pages"]).toBe(
      '"总页数"',
    );
  });
});
