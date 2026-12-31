import { describe, expect, it } from "vitest";

import { ParagraphLayoutError } from "@soeditor/render-kernel";
import { normalizeEmptyParagraphInsertionLine } from "./paragraph-line-metrics.js";

describe("empty paragraph insertion metric validation", () => {
  it.each([
    { height: 0, baseline: 0, width: 90 },
    { height: Number.NaN, baseline: 20, width: 90 },
    { height: 26, baseline: -1, width: 90 },
    { height: 26, baseline: 27, width: 90 },
    { height: 26, baseline: Number.POSITIVE_INFINITY, width: 90 },
    { height: 26, baseline: 20, width: -1 },
    { height: 26, baseline: 20, width: Number.NaN },
  ])(
    "rejects invalid native extent or baseline: %j",
    ({ height, baseline, width }) => {
      expect(() =>
        normalizeEmptyParagraphInsertionLine(
          "empty",
          1,
          {
            getHeight: () => height,
            getAlphabeticBaseline: () => baseline,
            getMaxWidth: () => width,
          },
          undefined,
        ),
      ).toThrow(ParagraphLayoutError);
    },
  );
});
