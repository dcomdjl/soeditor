import { describe, expect, it } from "vitest";

import {
  SOEDITOR_FLOW_BLOCK_GAP_CSS_VARIABLE,
  SOEDITOR_LINE_HEIGHT_CSS_VARIABLE,
} from "../index.js";

describe("Surface presentation contracts", () => {
  it("exports one generic inherited DOM token for the host flow gap", () => {
    expect(SOEDITOR_FLOW_BLOCK_GAP_CSS_VARIABLE).toBe(
      "--soeditor-flow-block-gap",
    );
  });

  it("exports one inherited unitless line-height multiplier token", () => {
    expect(SOEDITOR_LINE_HEIGHT_CSS_VARIABLE).toBe("--soeditor-line-height");
  });
});
