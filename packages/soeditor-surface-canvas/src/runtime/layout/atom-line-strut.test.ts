import { describe, expect, it } from "vitest";

import {
  layoutAtomVisualIntrinsic,
  stackBlocks,
} from "@soeditor/render-kernel";
import type {
  CanvasAtomVisual,
  BlockAtomRun,
  LayoutOptions,
} from "@soeditor/render-kernel";
import { applyCompositionDraft } from "./draft-layout.js";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "./layout.test-support.js";

describe("Canvas atom-only paragraph line strut", () => {
  it("keeps sibling flow extent and baselines independent from atom-local visuals", () => {
    const lineHeight = 26.4;
    const blockGap = 9.24;
    const options = createDeterministicLayoutOptions({
      contentWidth: 320,
      lineHeight,
      blockGap,
      textStyle: Object.freeze({
        fontFamilies: Object.freeze(["Soeditor Test"]),
        fontSize: 16,
        heightMultiplier: 1.65,
        halfLeading: true,
      }),
    });
    const compact = createTextBaselineAtom(
      "compact-atom",
      0,
      7,
      18,
      Object.freeze([
        Object.freeze({
          kind: "text" as const,
          text: "compact",
          textStyle: Object.freeze({
            fontSize: 12,
            heightMultiplier: 1,
          }),
        }),
        Object.freeze({
          kind: "vector" as const,
          fallbackText: "□",
          width: 12,
          height: 12,
          primitives: Object.freeze([]),
        }),
        Object.freeze({
          kind: "text" as const,
          text: " ",
          width: 1,
          baselineAnchor: true,
        }),
      ]),
      options,
    );
    const picker = createTextBaselineAtom(
      "picker-atom",
      0,
      6,
      24,
      Object.freeze([
        Object.freeze({
          kind: "text" as const,
          text: "picker",
          textStyle: Object.freeze({
            fontSize: 16,
            heightMultiplier: 1.2,
            halfLeading: true,
          }),
        }),
        Object.freeze({
          kind: "vector" as const,
          fallbackText: "⌄",
          width: 16,
          height: 16,
          primitives: Object.freeze([]),
        }),
        Object.freeze({
          kind: "text" as const,
          text: " ",
          width: 1,
          baselineAnchor: true,
        }),
      ]),
      options,
    );
    const mixed = createTextBaselineAtom(
      "mixed-atom",
      7,
      11,
      20,
      Object.freeze([
        Object.freeze({
          kind: "text" as const,
          text: "chip",
          textStyle: Object.freeze({
            fontSize: 14,
            heightMultiplier: 1,
          }),
        }),
        Object.freeze({
          kind: "text" as const,
          text: " ",
          width: 1,
          baselineAnchor: true,
        }),
      ]),
      options,
    );
    const intrinsic = Object.freeze([
      createDeterministicUnpositionedBlock({
        key: "plain",
        text: "plain text",
        options,
      }),
      createDeterministicUnpositionedBlock({
        key: "compact",
        text: "compact",
        atomRuns: Object.freeze([compact]),
        options,
      }),
      createDeterministicUnpositionedBlock({
        key: "picker",
        text: "picker",
        atomRuns: Object.freeze([picker]),
        options,
      }),
      createDeterministicUnpositionedBlock({
        key: "mixed",
        text: "before chip after",
        atomRuns: Object.freeze([mixed]),
        options,
      }),
    ]);

    const layout = stackBlocks(intrinsic, options);
    expect(layout.blocks).toHaveLength(4);
    for (const [index, block] of layout.blocks.entries()) {
      const line = block.lines[0];
      expect(block.lines).toHaveLength(1);
      expect(block.paragraph?.height).toBeCloseTo(lineHeight, 6);
      expect(block.box.marginBox.height).toBeCloseTo(lineHeight, 6);
      expect(line?.height).toBeCloseTo(lineHeight, 6);
      expect(line!.baseline - block.box.marginBox.y).toBeCloseTo(
        lineHeight * 0.8,
        6,
      );
      if (index > 0) {
        const previous = layout.blocks[index - 1]!;
        expect(block.box.marginBox.y - previous.box.marginBox.y).toBeCloseTo(
          lineHeight + blockGap,
          6,
        );
      }
      assertAtomVisualBaseline(block.atomRuns?.[0], line!.baseline);
    }

    const formalMixed = layout.blocks.at(-1)!;
    const draft = applyCompositionDraft(
      layout,
      {
        blockKey: formalMixed.key,
        startOffset: 0,
        endOffset: 0,
        preedit: "draft ",
      },
      options,
    );
    const draftMixed = draft.blocks.at(-1)!;
    expect(draftMixed.box.marginBox).toEqual(formalMixed.box.marginBox);
    expect(draftMixed.lines[0]!.baseline).toBeCloseTo(
      formalMixed.lines[0]!.baseline,
      6,
    );
    assertAtomVisualBaseline(
      draftMixed.atomRuns?.[0],
      draftMixed.lines[0]!.baseline,
    );
  });
});

function createTextBaselineAtom(
  key: string,
  start: number,
  end: number,
  height: number,
  visual: readonly CanvasAtomVisual[],
  options: LayoutOptions,
): BlockAtomRun {
  return Object.freeze({
    key,
    start,
    end,
    height,
    visual,
    visualLayout: layoutAtomVisualIntrinsic(key, visual, options),
    flowStyle: Object.freeze({
      textWrap: "inline" as const,
      verticalAlignment: "text-baseline" as const,
    }),
    flowDirection: "ltr" as const,
  });
}

function assertAtomVisualBaseline(
  atom: import("@soeditor/render-kernel").BlockAtomLayout | undefined,
  owningBaseline: number,
): void {
  if (atom === undefined) {
    return;
  }
  const anchor = atom.visualLayout.parts.find(
    (part) => part.kind === "text" && part.source.baselineAnchor === true,
  );
  if (anchor?.kind !== "text") {
    throw new Error("expected text-baseline atom anchor");
  }
  expect(
    atom.visualOrigin.y +
      anchor.paragraphOrigin.y +
      anchor.paragraph.lines[0]!.baseline,
  ).toBeCloseTo(owningBaseline, 6);
}
