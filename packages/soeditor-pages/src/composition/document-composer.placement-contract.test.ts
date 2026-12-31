import { describe, expect, it } from "vitest";

import { validateCanvasPlacementPlanForTest } from "@soeditor/testing";

import { createPagesDocumentComposer } from "./document-composer.js";
import { DEFAULT_PAGES_VISUAL_THEME } from "../presentation/visual-theme.js";
import {
  createDocumentComposeContext,
  createFlow,
  createTableFlow,
  formatWithBodyHeight,
} from "../tests/support/pages-composition-fixtures.js";

describe("Pages composer placement contract", () => {
  it("shares immutable table ownership and paper targets with the Surface boundary", () => {
    const body = createTableFlow("snapshot-table", "body-story", 5, 120);
    const header = createFlow(
      "snapshot-header",
      "header-story",
      ["header"],
      120,
    );
    const footer = createFlow(
      "snapshot-footer",
      "footer-story",
      ["footer"],
      120,
    );
    const flows = Object.freeze([body, header, footer]);
    const visualTheme = Object.freeze({
      ...DEFAULT_PAGES_VISUAL_THEME,
      cropMarks: Object.freeze({ color: "#c0c0c0", width: 1, length: 12 }),
      pageBorder: Object.freeze({ color: "#0f172a", width: 1.5 }),
    });
    const composer = createPagesDocumentComposer({
      pageGap: 24,
      visualTheme,
    });

    const candidate = composer.compose(
      Object.freeze({
        spec: Object.freeze({
          sections: Object.freeze([
            Object.freeze({
              key: "snapshot-section",
              format: formatWithBodyHeight(90, 160),
              bodyFlowId: body.id,
              templates: new Map([
                [
                  "default",
                  { headerFlowId: header.id, footerFlowId: footer.id },
                ],
              ]),
            }),
          ]),
          pageGap: 24,
          visualTheme,
          activeEditingRegion: Object.freeze({ kind: "body" as const }),
        }),
        flows,
      }),
      null,
      createDocumentComposeContext(),
    );

    expect(candidate.placement.targets.length).toBeGreaterThan(1);
    expect(Object.keys(candidate.placement).sort()).toEqual([
      "height",
      "targets",
      "width",
    ]);
    expect(candidate.placement.targets).toBe(candidate.artifact.targets);
    assertFrozenGraph(candidate.placement);
    for (const [
      targetIndex,
      artifactTarget,
    ] of candidate.artifact.targets.entries()) {
      const placementTarget = candidate.placement.targets[targetIndex]!;
      const artifactBody = artifactTarget.placements.find(
        (placement) => placement.flowId === body.id,
      )!;
      const placementBody = placementTarget.placements.find(
        (placement) => placement.flowId === body.id,
      )!;

      expect(placementBody.sourceOwnership).toEqual(
        artifactBody.sourceOwnership,
      );
      expect(placementBody.sourceOwnership).toBe(artifactBody.sourceOwnership);
      expect(placementBody.sourceOwnership?.[0]).toBe(
        artifactBody.sourceOwnership?.[0],
      );
      expect(placementBody.sourceOwnership?.[0]?.sourceRanges).toBe(
        artifactBody.sourceOwnership?.[0]?.sourceRanges,
      );
      expect(placementBody.sourceOwnership?.[0]?.sourceRanges[0]).toBe(
        artifactBody.sourceOwnership?.[0]?.sourceRanges[0],
      );
      expect(placementTarget.appearance?.decorations).toHaveLength(8);
      expect(placementTarget.appearance?.decorations).toEqual(
        artifactTarget.appearance?.decorations,
      );
      expect(placementTarget.appearance?.decorations).toBe(
        artifactTarget.appearance?.decorations,
      );
      expect(placementTarget.appearance?.border).toEqual({
        color: "#0f172a",
        width: 1.5,
      });
      expect(placementTarget.appearance?.border).toBe(
        artifactTarget.appearance?.border,
      );
    }
    expect(() =>
      validateCanvasPlacementPlanForTest(flows, candidate.placement),
    ).not.toThrow();
  });
});

function assertFrozenGraph(value: unknown, seen = new Set<object>()): void {
  if (typeof value !== "object" || value === null || seen.has(value)) return;
  seen.add(value);
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value)) assertFrozenGraph(child, seen);
}
