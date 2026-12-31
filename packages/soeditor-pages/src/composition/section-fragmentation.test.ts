import { describe, expect, it } from "vitest";

import { fragmentCanvasLinearFlow } from "@soeditor/testing";

import {
  createFlow,
  formatWithBodyHeight,
} from "../tests/support/pages-composition-fixtures.js";
import { fragmentPageSection } from "./section-fragmentation.js";

const GRID_CODES = [
  "GRID_AVOID_RELAXED",
  "GRID_ATOM_OVERFLOW",
  "GRID_HEADER_NO_BODY_SPACE",
  "GRID_HEADER_SPAN_CONFLICT",
  "GRID_NO_PROGRESS",
  "GRID_MINIMUM_UNITS_CONSTRAINT",
] as const;

describe("Pages fragmentation diagnostics", () => {
  it.each(GRID_CODES)(
    "preserves the specific %s failure when adapting Kernel results",
    (code) => {
      const body = createFlow("body", "body", ["body"], 100);
      const header = createFlow("header", "header", ["header"], 100);
      const footer = createFlow("footer", "footer", ["footer"], 100);
      const result = fragmentPageSection({
        firstPageNumber: 1,
        section: {
          key: "section",
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          format: formatWithBodyHeight(40, 140),
        },
        flowsById: new Map(
          [body, header, footer].map((flow) => [flow.id, flow]),
        ),
        fragmentLinearFlow(input) {
          return Object.freeze({
            ...fragmentCanvasLinearFlow(input),
            diagnostics: Object.freeze([
              Object.freeze({
                code,
                flowId: body.id,
                ownerKey: "cell-a",
                message: "specific grid constraint",
              }),
            ]),
          });
        },
      });
      expect(result.diagnostics).toEqual([
        {
          code: `PAGE_${code}`,
          sectionKey: "section",
          blockKey: "cell-a",
          message: "specific grid constraint",
        },
      ]);
    },
  );
});
